import type pg from 'pg';
import { ApiError } from '../../errors.js';
import { budgetMonthWindow } from '../../../shared/budgetMonth.js';
import { cadenceSql, minimumDaysSql } from '../recurring/occurrence.js';

export type Timeframe = 'daily'|'weekly'|'monthly'|'6-month'|'annual'|'this-week'|'this-month'|'last-month'|'last-30-days'|'this-year'|'custom';

interface Bounds {
  timezone:string; anchorDate:string; startLocal:string; endLocalExclusive:string;
  startUtc:string; endUtcExclusive:string;
}

function addDay(date:string):string {
  const next=new Date(`${date.slice(0,10)}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate()+1);
  return next.toISOString().slice(0,10);
}

export async function getDashboard(
  client:pg.PoolClient,userId:string,timeframe:Timeframe,anchor?:string,from?:string,to?:string,
){
  let monthRange: ReturnType<typeof budgetMonthWindow> | undefined;
  let previousMonthRange: ReturnType<typeof budgetMonthWindow> | undefined;
  if (['monthly', 'this-month', 'last-month'].includes(timeframe)) {
    const settings = (await client.query<{anchorDate:string;customMonthEnabled:boolean;monthStartDay:number}>(`
      SELECT COALESCE($2::date,(now() AT TIME ZONE timezone)::date)::text AS "anchorDate",
        custom_month_enabled AS "customMonthEnabled",month_start_day AS "monthStartDay"
      FROM users WHERE id=$1 AND EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=users.timezone)`,
      [userId,anchor??null])).rows[0];
    if (settings?.customMonthEnabled) {
      const steps = timeframe === 'last-month' ? 1 : 0;
      monthRange = budgetMonthWindow(settings.anchorDate, settings.monthStartDay, steps);
      previousMonthRange = budgetMonthWindow(settings.anchorDate, settings.monthStartDay, steps + 1);
    }
  }

  const boundsResult=await client.query<Bounds>(`
    WITH settings AS (
      SELECT timezone,COALESCE($3::date,(now() AT TIME ZONE timezone)::date) anchor_date
      FROM users WHERE id=$1
        AND EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=users.timezone)
    ), local_bounds AS (
      SELECT timezone,anchor_date,
        CASE $2
          WHEN 'custom' THEN $4::date::timestamp
          WHEN 'this-week' THEN date_trunc('week',anchor_date::timestamp)
          WHEN 'this-month' THEN COALESCE($6::date::timestamp,date_trunc('month',anchor_date::timestamp))
          WHEN 'last-month' THEN COALESCE($6::date::timestamp,date_trunc('month',anchor_date::timestamp)-interval '1 month')
          WHEN 'last-30-days' THEN anchor_date::timestamp-interval '29 days'
          WHEN 'this-year' THEN date_trunc('year',anchor_date::timestamp)
          WHEN 'daily' THEN anchor_date::timestamp
          WHEN 'weekly' THEN date_trunc('week',anchor_date::timestamp)
          WHEN 'monthly' THEN COALESCE($6::date::timestamp,date_trunc('month',anchor_date::timestamp))
          WHEN '6-month' THEN date_trunc('month',anchor_date::timestamp)-interval '5 months'
          WHEN 'annual' THEN date_trunc('year',anchor_date::timestamp)
        END start_local
      FROM settings
    ), complete AS (
      SELECT *,CASE $2
        WHEN 'custom' THEN $5::date::timestamp+interval '1 day'
        WHEN 'this-week' THEN anchor_date::timestamp+interval '1 day'
        WHEN 'this-month' THEN anchor_date::timestamp+interval '1 day'
        WHEN 'last-month' THEN COALESCE($7::date::timestamp,start_local+interval '1 month')
        WHEN 'last-30-days' THEN anchor_date::timestamp+interval '1 day'
        WHEN 'this-year' THEN anchor_date::timestamp+interval '1 day'
        WHEN 'daily' THEN start_local+interval '1 day'
        WHEN 'weekly' THEN start_local+interval '7 days'
        WHEN 'monthly' THEN COALESCE($7::date::timestamp,start_local+interval '1 month')
        WHEN '6-month' THEN start_local+interval '6 months'
        WHEN 'annual' THEN start_local+interval '1 year'
      END end_local FROM local_bounds
    )
    SELECT timezone,anchor_date::text AS "anchorDate",start_local::date::text AS "startLocal",
      end_local::date::text AS "endLocalExclusive",
      start_local AT TIME ZONE timezone AS "startUtc",
      end_local AT TIME ZONE timezone AS "endUtcExclusive" FROM complete`,
    [userId,timeframe,anchor??null,from??null,to??null,monthRange?.from??null,monthRange?.endExclusive??null]);
  const bounds=boundsResult.rows[0];
  if(!bounds)throw new ApiError(400,'invalid_timezone','The user timezone is not a valid IANA timezone.');

  // Each installment uses the original local day, clamped to the target month.
  // Differences of cumulative shares preserve the exact total, including sub-cents.
  const allocatedIncome = (await client.query(`
    WITH receipts AS (
      SELECT currency, income_amount AS amount, income_months AS months,
        (occurred_at AT TIME ZONE $3)::date AS received
      FROM ledger_reporting
      WHERE user_id=$4 AND income_amount>0 AND voided_at IS NULL
        AND occurred_at < $2 AND (income_months IS NOT NULL OR occurred_at >= $1)
    ), installments AS (
      SELECT currency, amount, months, i,
        received + make_interval(months => i) AS due
      FROM receipts CROSS JOIN LATERAL generate_series(0,coalesce(months,1)-1) AS i
    )
    SELECT currency, sum(CASE WHEN months IS NULL THEN amount ELSE
      CASE WHEN i=months-1 THEN amount ELSE round(amount*(i+1)/months,2) END
      - round(amount*i/months,2) END) AS amount
    FROM installments
    WHERE due >= $5::date AND due < $6::date
    GROUP BY currency HAVING bool_or(months IS NOT NULL)
    ORDER BY currency
  `, [bounds.startUtc,bounds.endUtcExclusive,bounds.timezone,userId,bounds.startLocal,bounds.endLocalExclusive])).rows;
  const range=[bounds.startUtc,bounds.endUtcExclusive];
  const cashFlow=(await client.query(`
    SELECT currency,
      (COALESCE(sum(spending_amount) FILTER(WHERE kind='expense'),0)-COALESCE(sum(spending_amount) FILTER(WHERE kind IN ('refund','reimbursement')),0))::numeric AS "actualSpending",
      COALESCE(sum(income_amount),0)::numeric AS "actualIncome",
      (COALESCE(sum(amount) FILTER(WHERE kind='income'),0)-
       COALESCE(sum(amount) FILTER(WHERE kind='expense'),0)+
       COALESCE(sum(amount) FILTER(WHERE kind IN ('refund','reimbursement')),0))::numeric AS "ordinaryNetCashFlow",
      COALESCE(sum(amount) FILTER(WHERE kind='asset_purchase'),0)::numeric AS "assetPurchases",
      COALESCE(sum(amount) FILTER(WHERE kind='asset_sale'),0)::numeric AS "assetSaleProceeds",
      COALESCE(sum(amount) FILTER(WHERE kind='liability_drawdown'),0)::numeric AS "liabilityDrawdowns",
      COALESCE(sum(amount) FILTER(WHERE kind='liability_payment'),0)::numeric AS "liabilityPayments"
    FROM ledger_reporting WHERE voided_at IS NULL AND occurred_at >= $1 AND occurred_at < $2
    GROUP BY currency ORDER BY currency`,range)).rows;

  const utilityImpact=(await client.query(`
    SELECT currency,sum(expense_impact)::numeric AS "utilityAdjustedCost"
    FROM daily_financial_impact WHERE impact_date >= $1::date AND impact_date < $2::date
    GROUP BY currency ORDER BY currency`,[bounds.startLocal,bounds.endLocalExclusive])).rows;

  const assetSummary=(await client.query(`
    SELECT currency,sum(initial_value)::numeric AS "cumulativePrincipal",
      sum(current_value)::numeric AS "currentValue",
      sum(absolute_return)::numeric AS "absoluteGainLoss",
      CASE WHEN sum(initial_value)=0 THEN NULL
        ELSE ((sum(current_value)-sum(initial_value))/sum(initial_value)*100)::numeric
      END AS "simpleReturnPercentage"
    FROM assets WHERE NOT is_archived GROUP BY currency ORDER BY currency`)).rows;

  const liabilitySummary=(await client.query(`
    SELECT currency,sum(original_principal)::numeric AS "originalPrincipal",
      sum(outstanding_balance)::numeric AS "outstandingBalance"
    FROM liabilities WHERE status='active' GROUP BY currency ORDER BY currency`)).rows;

  const spendingByCategory=(await client.query(`
    SELECT t.currency,t.effective_category_id AS "categoryId",COALESCE(c.name,'Uncategorized') AS "categoryName",
      sum(CASE WHEN t.kind IN ('refund','reimbursement') THEN -t.spending_amount ELSE t.spending_amount END)::numeric AS "actualSpending"
    FROM transaction_spending t LEFT JOIN categories c ON c.id=t.effective_category_id
    WHERE t.voided_at IS NULL AND t.kind IN ('expense','refund','reimbursement') AND t.occurred_at >= $1 AND t.occurred_at < $2
    GROUP BY t.currency,t.effective_category_id,c.name ORDER BY t.currency,"actualSpending" DESC`,range)).rows;

  const accountBalances=(await client.query(`
    SELECT b.account_id AS "accountId",b.name,b.currency,a.opening_balance AS "openingBalance",
      b.current_balance AS "currentBalance" FROM account_balances b
    JOIN accounts a ON a.id=b.account_id AND a.user_id=b.user_id
    WHERE NOT a.is_archived ORDER BY b.currency,b.name`)).rows;

  const actualTrend=(await client.query(`
    SELECT currency,
      (CASE WHEN $3 IN ('6-month','annual','this-year')
        THEN date_trunc('month',occurred_at AT TIME ZONE $4)
        ELSE date_trunc('day',occurred_at AT TIME ZONE $4) END)::text AS "bucketStartLocal",
      (COALESCE(sum(spending_amount) FILTER(WHERE kind='expense'),0)-COALESCE(sum(spending_amount) FILTER(WHERE kind IN ('refund','reimbursement')),0))::numeric AS "actualSpending",
      COALESCE(sum(income_amount),0)::numeric AS "actualIncome",
      COALESCE(sum(amount) FILTER(WHERE kind='asset_purchase'),0)::numeric AS "assetPurchases"
    FROM ledger_reporting WHERE voided_at IS NULL AND occurred_at >= $1 AND occurred_at < $2
      AND kind IN ('expense','refund','reimbursement','income','asset_purchase')
    GROUP BY currency,"bucketStartLocal" ORDER BY "bucketStartLocal",currency`,
    [...range,timeframe,bounds.timezone])).rows;

  const utilityTrend=(await client.query(`
    SELECT currency,
      (CASE WHEN $3 IN ('6-month','annual','this-year') THEN date_trunc('month',impact_date::timestamp)
        ELSE impact_date::timestamp END)::text AS "bucketStartLocal",
      sum(expense_impact)::numeric AS "utilityAdjustedCost"
    FROM daily_financial_impact WHERE impact_date >= $1::date AND impact_date < $2::date
    GROUP BY currency,"bucketStartLocal" ORDER BY "bucketStartLocal",currency`,
    [bounds.startLocal,bounds.endLocalExclusive,timeframe])).rows;

  const assetGrowthTrend=(await client.query(`
    WITH valuation_gains AS (
      SELECT a.currency,v.asset_id,v.id,v.valued_at,
        v.value-COALESCE((
          SELECT sum(c.amount) FROM asset_contributions c
          WHERE c.asset_id=v.asset_id AND c.voided_at IS NULL AND c.contributed_at<=v.valued_at
        ),0) unrealized_gain
      FROM asset_valuations v JOIN assets a ON a.id=v.asset_id WHERE NOT a.is_archived
    ), changes AS (
      SELECT currency,valued_at,
        unrealized_gain-lag(unrealized_gain) OVER(PARTITION BY asset_id ORDER BY valued_at,id) gain_change
      FROM valuation_gains
    )
    SELECT currency,
      (CASE WHEN $3 IN ('6-month','annual','this-year')
        THEN date_trunc('month',valued_at AT TIME ZONE $4)
        ELSE date_trunc('day',valued_at AT TIME ZONE $4) END)::text AS "bucketStartLocal",
      sum(gain_change)::numeric AS "unrealizedGainChange"
    FROM changes WHERE valued_at >= $1 AND valued_at < $2 AND gain_change IS NOT NULL
    GROUP BY currency,"bucketStartLocal" ORDER BY "bucketStartLocal",currency`,
    [...range,timeframe,bounds.timezone])).rows;

  const comparisonBounds = (await client.query(`SELECT
    COALESCE($3::date,($1::date-($2::date-$1::date)))::text AS "startLocal",
    CASE WHEN $3::date IS NULL THEN $1::date
      WHEN $5 THEN LEAST($4::date,$3::date+($2::date-$1::date))
      ELSE $4::date END::text AS "endLocalExclusive"`,
    [bounds.startLocal,bounds.endLocalExclusive,previousMonthRange?.from??null,previousMonthRange?.endExclusive??null,timeframe==='this-month'])).rows[0];
  const previousCashFlow=(await client.query(`SELECT currency,
    (COALESCE(sum(spending_amount) FILTER(WHERE kind='expense'),0)-COALESCE(sum(spending_amount) FILTER(WHERE kind IN ('refund','reimbursement')),0))::numeric AS "actualSpending",
    COALESCE(sum(income_amount),0)::numeric AS "actualIncome"
    FROM ledger_reporting WHERE voided_at IS NULL AND kind IN ('expense','refund','reimbursement','income')
      AND occurred_at >= ($1::date::timestamp AT TIME ZONE $3)
      AND occurred_at < ($2::date::timestamp AT TIME ZONE $3)
    GROUP BY currency ORDER BY currency`,[comparisonBounds.startLocal,comparisonBounds.endLocalExclusive,bounds.timezone])).rows;
  const balanceTotals=(await client.query(`SELECT b.currency,sum(b.current_balance)::numeric AS balance
    FROM account_balances b JOIN accounts a ON a.id=b.account_id WHERE NOT a.is_archived
    GROUP BY b.currency ORDER BY b.currency`)).rows;
  // Running balance of the accounts that account_balances reports. An account counts
  // from the day it was first tracked, so earlier dates never show an unknown amount.
  // Single-day ranges step by hour.
  const hourly=bounds.endLocalExclusive<=addDay(bounds.startLocal);
  const history=(await client.query(`
    WITH movements AS (
      SELECT a.id,a.currency,t.occurred_at AT TIME ZONE $3 AS at,
        CASE WHEN t.destination_account_id=a.id THEN t.amount ELSE -t.amount END AS delta
      FROM accounts a JOIN transactions t ON t.user_id=a.user_id
        AND a.id IN (t.source_account_id,t.destination_account_id)
      WHERE NOT a.is_archived AND t.voided_at IS NULL
    ), changes AS (
      SELECT a.currency,date_trunc('day',LEAST(a.created_at AT TIME ZONE $3,(SELECT min(at) FROM movements m WHERE m.id=a.id))) AS at,
        a.opening_balance AS delta
      FROM accounts a WHERE NOT a.is_archived
      UNION ALL SELECT currency,at,delta FROM movements
    ), steps AS (
      SELECT currency,greatest($1::date::timestamp,date_trunc($4,at)) AS at,sum(delta) AS delta
      FROM changes WHERE at < $2::date::timestamp GROUP BY 1,2
    )
    SELECT currency,to_char(at,$5) AS day,sum(delta) OVER (PARTITION BY currency ORDER BY at)::numeric AS balance
    FROM steps ORDER BY currency,at`,
    [bounds.startLocal,bounds.endLocalExclusive,bounds.timezone,hourly?'hour':'day',hourly?'YYYY-MM-DD"T"HH24':'YYYY-MM-DD'])).rows;
  // Lending outstanding at each date, using the day every repayment arrived.
  const lent=(await client.query(`
    WITH changes AS (
      SELECT currency,occurred_at AT TIME ZONE $3 AS at,amount AS delta
      FROM transactions WHERE is_lending AND voided_at IS NULL
      UNION ALL
      SELECT loan.currency,receipt.occurred_at AT TIME ZONE $3,-share.amount
      FROM reimbursement_shares share
        JOIN transactions receipt ON receipt.id=share.repayment_id
        JOIN transactions loan ON loan.id=share.expense_id
      WHERE loan.is_lending AND loan.voided_at IS NULL AND receipt.voided_at IS NULL
    ), steps AS (
      SELECT currency,greatest($1::date::timestamp,date_trunc($4,at)) AS at,sum(delta) AS delta
      FROM changes WHERE at < $2::date::timestamp GROUP BY 1,2
    )
    SELECT currency,to_char(at,$5) AS day,sum(delta) OVER (PARTITION BY currency ORDER BY at)::numeric AS amount
    FROM steps ORDER BY currency,at`,
    [bounds.startLocal,bounds.endLocalExclusive,bounds.timezone,hourly?'hour':'day',hourly?'YYYY-MM-DD"T"HH24':'YYYY-MM-DD'])).rows;
  const moneyLent=(await client.query(`SELECT currency,sum(outstanding_amount)::numeric AS "outstandingAmount",count(*)::integer AS "peoplePayments"
    FROM transaction_spending WHERE is_lending AND voided_at IS NULL AND outstanding_amount>0
    GROUP BY currency ORDER BY currency`)).rows;
  const recentTransactions=(await client.query(`SELECT t.id,CASE WHEN t.is_lending THEN 'lending' ELSE t.kind::text END AS kind,CASE WHEN t.is_lending THEN t.amount WHEN t.kind='expense' THEN t.spending_amount ELSE t.amount END AS amount,t.currency,t.occurred_at AS "occurredAt",
    CASE WHEN t.is_lending THEN t.loan_borrower ELSE COALESCE(t.description,t.merchant,c.name,replace(t.kind::text,'_',' ')) END AS title
    FROM transaction_spending t LEFT JOIN categories c ON c.id=t.effective_category_id
    WHERE t.voided_at IS NULL AND t.occurred_at >= $1 AND t.occurred_at < $2
    ORDER BY t.occurred_at DESC,t.id DESC LIMIT 6`,range)).rows;
  const plannedExpenses = (await client.query(`
    WITH schedules AS (
      SELECT id, name, kind, amount, currency, source_account_id,destination_account_id, next_due_on,
        LEAST(ends_on, $2::date - 1) AS last_day,
        ${minimumDaysSql} AS minimum_days,
        ${cadenceSql} AS cadence
      FROM recurring_rules
      WHERE is_active AND kind IN ('expense','income','transfer')
        AND next_due_on < $2::date AND (ends_on IS NULL OR ends_on >= $1::date)
    ), occurrences AS (
      SELECT schedules.*, (next_due_on + cadence * offset_index)::date AS due_on
      FROM schedules
      CROSS JOIN LATERAL generate_series(0, (last_day - next_due_on) / minimum_days) AS offset_index
    )
    SELECT id, name, kind, amount, currency, coalesce(source_account_id,destination_account_id) AS "sourceAccountId",destination_account_id AS "destinationAccountId", due_on::text AS "dueOn"
    FROM occurrences o
    WHERE due_on BETWEEN $1::date AND last_day
      AND NOT EXISTS (
        SELECT 1 FROM transactions t
        WHERE t.recurring_rule_id = o.id AND t.voided_at IS NULL
          AND COALESCE(t.recurring_due_on, (t.occurred_at AT TIME ZONE $3)::date) = o.due_on
      )
    ORDER BY due_on, name, id
  `, [bounds.startLocal,bounds.endLocalExclusive,bounds.timezone])).rows;
  return {plannedExpenses,allocatedIncome,moneyLent,timeframe,bounds,comparisonBounds,previousCashFlow,balanceTotals,recentTransactions,cashFlow,utilityImpact,assetSummary,liabilitySummary,
    spendingByCategory,accountBalances,trends:{history,lent,actualCashFlow:actualTrend,
      utilityImpact:utilityTrend,assetUnrealizedGainChange:assetGrowthTrend}};
}
