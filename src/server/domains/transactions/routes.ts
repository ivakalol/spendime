import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { MAX_BULK_TRANSACTIONS } from '../../../shared/transactionAssignment.js';
import { translateDatabaseError } from '../../db/errors.js';
import { ApiError } from '../../errors.js';
import { requireAuthentication } from '../../middleware/authenticate.js';
import { inUserTransaction, pickFields, requireRow } from '../../routes/helpers.js';
import {
  currencySchema, dateSchema, paginationSchema, positiveMoneySchema,
  timestampSchema, uuidSchema,
} from '../../validation/common.js';
import type { TransactionWrite } from './model.js';
import { getTransaction, listTransactions, reverseTransaction } from './repository.js';
import { createTransaction, editTransaction, setTransactionsCategory } from './service.js';
import { ruleSchema, validateReferences as validateRuleReferences } from '../recurring/routes.js';
import { createRule } from '../recurring/repository.js';
import { setTransactionEvent, setTransactionsEvent } from '../events/repository.js';
import { correctBankDirection } from './bankDirection.js';

const paymentScheduleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  intervalCount: z.number().int().positive().max(10_000),
  intervalUnit: z.enum(['day', 'week', 'month', 'year']),
  startsOn: dateSchema,
  nextDueOn: dateSchema,
  endsOn: dateSchema.nullable().optional().default(null),
}).strict();

const nullableId = uuidSchema.nullable().optional().default(null);
const transactionSchema = z.object({
  kind: z.enum([
    'expense', 'income', 'refund', 'reimbursement', 'transfer', 'asset_purchase', 'asset_sale',
    'liability_drawdown', 'liability_payment', 'adjustment',
  ]),
  method: z.enum(['standard', 'amortized', 'recurring']).default('standard'),
  sourceAccountId: nullableId,
  destinationAccountId: nullableId,
  categoryId: nullableId,
  originalTransactionId: nullableId,
  isLending: z.boolean().optional().default(false),
  loanBorrower: z.string().trim().min(1).max(120).nullable().optional().default(null),
  incomeMonths: z.number().int().min(2).max(120).nullable().optional(),
  loanDueOn: dateSchema.nullable().optional().default(null),
  remainderIsIncome:z.boolean().default(false),
  reimbursementAllocations: z.array(z.object({expenseId:uuidSchema,amount:positiveMoneySchema}).strict()).max(100).optional().default([]),
  assetId: nullableId,
  liabilityId: nullableId,
  recurringRuleId: nullableId,
  amount: positiveMoneySchema,
  currency: currencySchema,
  occurredAt: timestampSchema,
  description: z.string().trim().max(2_000).nullable().optional().default(null),
  merchant: z.string().trim().max(120).nullable().optional().default(null),
  amortizationStart: dateSchema.nullable().optional().default(null),
  amortizationEnd: dateSchema.nullable().optional().default(null),
}).strict().superRefine((value, context) => {
  const fail = (message: string, path: string) => context.addIssue({
    code: 'custom', message, path: [path],
  });
  if (value.incomeMonths != null && value.kind !== 'income') fail('Only income can be spread across months.', 'incomeMonths');
  if (value.isLending && (value.kind !== 'expense' || value.method !== 'standard' || !value.loanBorrower || value.categoryId || value.assetId || value.liabilityId || value.recurringRuleId)) fail('Enter who owes you and use a standard payment without a category.', 'loanBorrower');
  if (!value.isLending && (value.loanBorrower || value.loanDueOn)) fail('Loan details require Money lent.', 'isLending');
  if (value.kind === 'reimbursement' && value.method !== 'standard') {
    fail('Money paid back must be a standard transaction.', 'method');
  }

  if (value.reimbursementAllocations.length && (value.kind !== 'reimbursement' || value.originalTransactionId)) fail('Invalid repayment split.', 'reimbursementAllocations');
  if (value.kind === 'reimbursement' && !value.originalTransactionId && !value.reimbursementAllocations.length) fail('Choose an expense for this repayment.', 'originalTransactionId');
  if (value.method === 'amortized') {
    if (value.kind !== 'expense') fail('Only expenses can be amortized.', 'method');
    if (!value.amortizationStart || !value.amortizationEnd ||
        value.amortizationEnd < value.amortizationStart) {
      fail('Amortization requires a valid inclusive date range.', 'amortizationEnd');
    }
  } else if (value.amortizationStart || value.amortizationEnd) {
    fail('Amortization dates are only allowed for amortized transactions.', 'amortizationStart');
  }
  if ((value.method === 'recurring') !== Boolean(value.recurringRuleId)) {
    fail('Recurring transactions require exactly one recurring rule.', 'recurringRuleId');
  }
  if (value.originalTransactionId && value.kind !== 'reimbursement') fail('Only money paid back can link to an expense.', 'originalTransactionId');
  const source = Boolean(value.sourceAccountId);
  const destination = Boolean(value.destinationAccountId);
  const validAccounts =
    (value.kind === 'expense' && source && !destination) ||
    (['income','refund','reimbursement'].includes(value.kind) && !source && destination) ||
    (value.kind === 'transfer' && source && destination &&
      value.sourceAccountId !== value.destinationAccountId) ||
    (value.kind === 'asset_purchase' && source && !destination && Boolean(value.assetId)) ||
    (value.kind === 'asset_sale' && !source && destination && Boolean(value.assetId)) ||
    (value.kind === 'liability_drawdown' && destination && Boolean(value.liabilityId)) ||
    (value.kind === 'liability_payment' && source && Boolean(value.liabilityId)) ||
    (value.kind === 'adjustment' && source !== destination);
  if (!validAccounts) fail('Account references do not match the transaction kind.', 'kind');
});

const createSchema = transactionSchema.safeExtend({ eventId: uuidSchema.optional() });
const transactionIds = z.array(uuidSchema).min(1).max(MAX_BULK_TRANSACTIONS)
  .transform(ids => [...new Set(ids.map(id => id.toLowerCase()))]);
const bulkAssignmentSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('event'), transactionIds, eventId: uuidSchema }),
  z.strictObject({ action: z.literal('category'), transactionIds, categoryId: uuidSchema.nullable() }),
]);

const listSchema = paginationSchema.extend({
  from: timestampSchema.optional(),
  to: timestampSchema.optional(),
  accountId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  kind: z.enum([
    'expense', 'income', 'refund', 'reimbursement', 'transfer', 'asset_purchase', 'asset_sale',
    'liability_drawdown', 'liability_payment', 'adjustment',
  ]).optional(),
  uncategorized: z.enum(['true','false']).optional(),
  lending: z.enum(['true','false']).optional(),
  currency: currencySchema.optional(),
  projectLinkable: z.enum(['true', 'false']).optional(),
  spendingLinkable: z.enum(['true', 'false']).optional(),
  repaymentFor: uuidSchema.optional(),
  search: z.string().trim().max(120).optional(),
  assetId: uuidSchema.optional(),
  liabilityId: uuidSchema.optional(),
  includeVoided: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  dayTotals: z.enum(['true', 'false']).optional(),
  sort: z.enum(['occurredAt', 'amount', 'createdAt']).default('occurredAt'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});

const sortColumns = {
  occurredAt: 't.occurred_at', amount: 't.amount', createdAt: 't.created_at',
} as const;

export function createTransactionsRouter(pool: pg.Pool): Router {
  const router = Router();
  router.use(requireAuthentication(pool));
  router.get('/', async (request, response) => {
    const query = listSchema.parse(request.query);
    if (query.from && query.to && Date.parse(query.from) >= Date.parse(query.to)) {
      throw new ApiError(400, 'invalid_date_range', '`from` must be earlier than `to`.');
    }
    const result = await inUserTransaction(pool, request, (client) => listTransactions(client, {
      limit: query.limit, offset: query.offset, from: query.from, to: query.to,
      uncategorized: query.uncategorized === 'true',
      repaymentFor: query.repaymentFor,
      accountId: query.accountId, categoryId: query.categoryId, kind: query.kind,
      assetId: query.assetId, liabilityId: query.liabilityId, search: query.search, lending: query.lending === 'true' ? true : undefined,
      currency: query.currency, spendingLinkable: query.spendingLinkable === 'true' || query.projectLinkable === 'true',
      includeVoided: query.includeVoided, dayTotals: query.dayTotals === 'true' && query.sort === 'occurredAt',
      sortSql: sortColumns[query.sort],
      directionSql: query.direction === 'asc' ? 'ASC' : 'DESC',
    }));
    response.json({ data: result.items, meta: { limit: query.limit, offset: query.offset, total: result.total, ...(result.days ? { days: result.days } : {}) } });
  });
  router.get('/:id', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const data = await inUserTransaction(pool, request, async (client) =>
      requireRow(await getTransaction(client, id)));
    response.json({ data });
  });
  router.post('/', async (request, response) => {
    const { eventId, ...input } = createSchema.parse(request.body);
    try {
      const data = await inUserTransaction(pool, request, async (client, userId) => {
        const transaction = await createTransaction(client, userId, input as TransactionWrite);
        if (!eventId) return transaction;
        await setTransactionEvent(client, userId, transaction.id, eventId);
        return requireRow(await getTransaction(client, transaction.id));
      });
      response.status(201).json({ data });
    } catch (error) { translateDatabaseError(error); }
  });
  router.post('/bulk-assign', async (request, response) => {
    const input = bulkAssignmentSchema.parse(request.body);
    try {
      await inUserTransaction(pool, request, (client, userId) => input.action === 'event'
        ? setTransactionsEvent(client, userId, input.transactionIds, input.eventId)
        : setTransactionsCategory(client, input.transactionIds, input.categoryId));
      response.status(204).send();
    } catch (error) { translateDatabaseError(error); }
  });
  router.patch('/:id/refund', async (request,response) => {
    const id=uuidSchema.parse(request.params.id);
    const {expenseId}=z.strictObject({expenseId:uuidSchema.nullable()}).parse(request.body);
    try {
      const data=await inUserTransaction(pool,request,async(client,userId)=>{
        const receipt=requireRow((await client.query(`SELECT kind FROM transactions WHERE id=$1
          AND kind IN ('income','refund') AND method='standard' AND voided_at IS NULL FOR UPDATE`,[id])).rows[0]);
        await client.query('DELETE FROM bank_refund_links WHERE refund_transaction_id=$1',[id]);
        if (expenseId) {
          const expense=requireRow((await client.query(`SELECT category_id FROM transactions WHERE id=$1
            AND kind='expense' AND NOT is_lending AND voided_at IS NULL FOR UPDATE`,[expenseId])).rows[0]);
          await client.query(`UPDATE transactions SET kind='refund',income_months=NULL,category_id=$2 WHERE id=$1`,[id,expense.category_id]);
          await client.query('INSERT INTO bank_refund_links(refund_transaction_id,user_id,original_transaction_id) VALUES($1,$2,$3)',[id,userId,expenseId]);
        } else if (receipt.kind==='refund') {
          await client.query("UPDATE transactions SET kind='income',category_id=NULL WHERE id=$1",[id]);
        }
        return getTransaction(client,id);
      });
      response.json({data});
    } catch(error){translateDatabaseError(error);}
  });
  router.patch('/:id/repayment', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const {remainderIsIncome,...share} = z.strictObject({ expenseId: uuidSchema, amount: positiveMoneySchema,
      remainderIsIncome:z.boolean().default(false) }).parse(request.body);
    if (share.expenseId === id) throw new ApiError(400, 'invalid_expense', 'Choose an active expense in the same currency.');
    try {
      const data = await inUserTransaction(pool, request, async client => {
        // Append against the current row, so concurrent selections cannot replace earlier shares.
        // The trigger locks the original expenses and checks both limits in exact decimals.
        const result = await client.query(`UPDATE transactions SET
          kind='reimbursement', method='standard', income_months=NULL, recurring_rule_id=NULL,recurring_due_on=NULL,
          remainder_is_income=$5 AND amount>$2::numeric,
          original_transaction_id=CASE WHEN kind='income' AND amount=$2::numeric THEN $3::uuid END,
          reimbursement_allocations=CASE WHEN kind='income' AND amount=$2::numeric THEN '[]'::jsonb
            ELSE reimbursement_allocations || $4::jsonb END
          WHERE id=$1 AND voided_at IS NULL AND recurring_due_on IS NULL AND NOT remainder_is_income AND (kind='income' OR
            (kind='reimbursement' AND jsonb_array_length(reimbursement_allocations) BETWEEN 1 AND 99))
          RETURNING id`, [id, share.amount, share.expenseId, JSON.stringify([share]),remainderIsIncome]);
        requireRow(result.rows[0]);
        return requireRow(await getTransaction(client, id));
      });
      response.json({data});
    } catch (error) { translateDatabaseError(error); }
  });
  router.patch('/:id/bank-direction', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const { direction } = z.object({ direction: z.enum(['credit','debit']) }).strict().parse(request.body);
    try {
      const data = await inUserTransaction(pool, request, async client =>
        requireRow(await correctBankDirection(client, id, direction)));
      response.json({data});
    } catch (error) { translateDatabaseError(error); }
  });
  router.patch('/:id', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    try {
      const data = await inUserTransaction(pool, request, async (client, userId) => {
        await client.query('SELECT id FROM transactions WHERE id=$1 FOR UPDATE', [id]);
        const current = requireRow(await getTransaction(client, id));
        const { paymentSchedule, ...changes } = request.body;
        const merged = {
          ...pickFields(current,[
            'kind','method','sourceAccountId','destinationAccountId','categoryId','assetId',
            'liabilityId','recurringRuleId','amount','currency','occurredAt','description',
            'merchant','amortizationStart','amortizationEnd','originalTransactionId','reimbursementAllocations','isLending','loanBorrower','loanDueOn','incomeMonths','remainderIsIncome',
          ]), ...changes,
        };
        if (paymentSchedule !== undefined) {
          if (current.voidedAt || current.recurringRuleId || merged.kind !== 'expense' || merged.method !== 'recurring') {
            throw new ApiError(409, 'invalid_payment_conversion', 'Only an unlinked, active expense can become a new regular payment.');
          }
          const schedule = paymentScheduleSchema.parse(paymentSchedule);
          if (schedule.nextDueOn <= schedule.startsOn) {
            throw new ApiError(400, 'invalid_payment_schedule', 'The next payment must be after this payment.');
          }
          const rule = ruleSchema.parse({
            ...schedule, kind: merged.kind, sourceAccountId: merged.sourceAccountId,
            destinationAccountId: merged.destinationAccountId, categoryId: merged.categoryId,
            assetId: merged.assetId, liabilityId: merged.liabilityId,
            amount: merged.amount, currency: merged.currency, description: merged.description, isActive: true,
          });
          await validateRuleReferences(client, rule);
          merged.recurringRuleId = (await createRule(client, userId, rule)).id;
        }
        const input = transactionSchema.parse(merged) as TransactionWrite;
        const edited = requireRow(await editTransaction(client, id, input));
        if (Object.hasOwn(request.body, 'categoryId') && request.body.categoryId !== current.categoryId) {
          await client.query(`UPDATE transactions SET category_locked=true WHERE id=$1
            AND EXISTS(SELECT 1 FROM bank_transactions WHERE ledger_transaction_id=$1)`, [id]);
        }
        return edited;
      });
      response.json({ data });
    } catch (error) { translateDatabaseError(error); }
  });
  router.delete('/:id', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const reason = z.string().trim().max(250).optional().parse(request.query.reason) ?? null;
    try {
      const success = await inUserTransaction(pool, request, (client) => reverseTransaction(client, id, reason));
      requireRow(success ? true : undefined);
      response.status(204).send();
    } catch (error) { translateDatabaseError(error); }
  });
  return router;
}
