import { useInterface } from '../experimental/Interface';
import { Link } from 'react-router-dom';
import { categoryLabel } from '../utils/categoryLabel';
import { Archive, ArrowDown, ArrowUp, Pencil, Plus, RotateCcw, Shapes, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useArchiveCategory, useCategories, useCreateCategory, useUpdateCategory, useRestoreCategory, usePermanentlyDeleteCategory, useReorderCategories } from '../api/queries';
import { useLanguage } from '../i18n';
import type { Category, CategoryInput } from '../api/types';
import { Badge, Button, Card, EmptyState, ErrorState, Field, FormError, Input, LoadingState, Modal, PageHeader, Select } from '../components/ui';
const blank:CategoryInput={name:'',kind:'expense',color:'#d06f4b',icon:null};

export default function CategoriesPage(){
  const { experimental } = useInterface();
  const query=useCategories(true);
  const reorder=useReorderCategories();
  const {t}=useLanguage();
  const [ordering,setOrdering]=useState(false);
  const [dialog,setDialog]=useState<{open:boolean;value:Category|null}>({open:false,value:null});
  const move=(index:number,direction:number)=>{
    if(reorder.isPending||!query.data)return;
    const ids=query.data.map(item=>item.id);
    const target=index+direction;
    if(target<0||target>=ids.length)return;
    [ids[index],ids[target]]=[ids[target]!,ids[index]!];
    reorder.mutate({ids});
  };
  return <><PageHeader eyebrow="Organization" title="Categories" description="Categories answer: what was this money for? Default categories belong to you and can be renamed, customized or removed." action={<div className="flex flex-wrap gap-2"><Button variant="secondary" disabled={!query.data?.length||reorder.isPending} onClick={()=>setOrdering(!ordering)}>{ordering?t("Done"):t("Reorder categories")}</Button><Button onClick={()=>setDialog({open:true,value:null})}><Plus className="size-4"/>{t("Add category")}</Button></div>}/>
    {ordering&&<p className="mb-4 text-sm text-muted" role="status">{t(reorder.isPending?'Saving category order…':'Use the arrows to move categories earlier or later. Changes save automatically and apply to transaction category menus.')}</p>}
    <FormError error={reorder.error}/>
    {query.isPending?<LoadingState/>:query.isError?<ErrorState error={query.error} retry={()=>query.refetch()}/>:query.data.length===0?<EmptyState icon={<Shapes/>} title="No categories" description="Create a category to make your spending breakdown more useful."/>:<div className={experimental ? 'xp-categories' : 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3'}>{query.data.map((item,index)=><Card key={item.id} className={`card-lift flex items-center gap-3 p-4 sm:p-4 ${item.isArchived?'bg-brand/[.025]':''}`}><span className="size-3 shrink-0 rounded-full shadow-sm ring-4 ring-brand/[.035]" style={{backgroundColor:item.color??'#879392'}}/><div className="min-w-0 flex-1"><p className="break-words font-semibold">{experimental && !ordering ? <Link className="xp-link" to={'/app/transactions?category=' + encodeURIComponent(item.id)}>{categoryLabel(item,t)} →</Link> : categoryLabel(item,t)}</p><div className="mt-1.5 flex flex-wrap gap-1"><Badge>{item.kind}</Badge>{item.isSystem&&<Badge tone="info">{t("Default")}</Badge>}{item.isArchived&&<Badge>{t("Archived")}</Badge>}</div></div>{ordering?<div className="flex shrink-0 gap-1"><Button variant="ghost" className="min-w-11 px-2" disabled={index===0||reorder.isPending} aria-label={t('Move {name} earlier',{name:categoryLabel(item,t)})} onClick={()=>move(index,-1)}><ArrowUp className="size-4"/></Button><Button variant="ghost" className="min-w-11 px-2" disabled={index===query.data.length-1||reorder.isPending} aria-label={t('Move {name} later',{name:categoryLabel(item,t)})} onClick={()=>move(index,1)}><ArrowDown className="size-4"/></Button></div>:<button className="control-press grid size-11 shrink-0 place-items-center rounded-xl outline-none hover:bg-brand/[.06] focus-visible:ring-2 focus-visible:ring-accent active:scale-95" onClick={()=>setDialog({open:true,value:item})} aria-label={`${t(item.isArchived?'Manage':'Edit')} ${categoryLabel(item,t)}`}>{item.isArchived?<Archive className="size-4"/>:<Pencil className="size-4"/>}</button>}</Card>)}</div>}
    <CategoryDialog {...dialog} onClose={()=>setDialog({open:false,value:null})}/></>;
}
function CategoryDialog({open,value,onClose}:{open:boolean;value:Category|null;onClose:()=>void}){
  const { t } = useLanguage();

  const [form,setForm]=useState<CategoryInput>(blank);
  const [nameEdited,setNameEdited]=useState(false);
  const create=useCreateCategory(); const update=useUpdateCategory(value?.id??''); const archive=useArchiveCategory();
  const restore=useRestoreCategory(value?.id??''); const remove=usePermanentlyDeleteCategory();
  const mutation=value?update:create;
  const busy=mutation.isPending||archive.isPending||restore.isPending||remove.isPending;
  useEffect(()=>{
    setNameEdited(false);
    setForm(value?{name:value.name,kind:value.kind,color:value.color,icon:value.icon}:blank);
    create.reset();update.reset();archive.reset();restore.reset();remove.reset();
  },[value,open]);
  return <Modal open={open} onClose={()=>{if(!busy)onClose();}} title={value?.isArchived?'Archived category':value?'Edit category':'New category'}><form className="grid gap-4" onSubmit={(e:FormEvent)=>{e.preventDefault();if(!busy&&!value?.isArchived)mutation.mutate(form,{onSuccess:onClose});}}>
    {value?.isArchived&&<p className="text-sm text-muted">{t("Restore this category to use and edit it again. Permanent deletion keeps financial entries but makes them uncategorized and removes associated bank categorization rules.")}</p>}
    <Field label="Name"><Input value={!nameEdited&&value?categoryLabel(value,t):form.name} maxLength={80} disabled={busy||value?.isArchived} onChange={e=>{setNameEdited(true);setForm({...form,name:e.target.value});}} required/></Field>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-1 sm:gap-4"><Field label="Used for"><Select value={form.kind} disabled={busy||value?.isArchived} onChange={e=>setForm({...form,kind:e.target.value as Category['kind']})}><option value="expense">{t("Expenses")}</option><option value="income">{t("Income")}</option><option value="both">{t("Both")}</option></Select></Field>
    <Field label="Color"><Input type="color" value={form.color??'#d06f4b'} disabled={busy||value?.isArchived} onChange={e=>setForm({...form,color:e.target.value})}/></Field></div>
    <FormError error={mutation.error||archive.error||restore.error||remove.error}/>
    {value&&!value.isArchived&&<p className="text-sm text-muted">{t("Archiving hides this category from new entries and keeps historical labels. Archive it first to delete it permanently.")}</p>}
    <div className="modal-actions">{value?.isArchived?<>
      <Button type="button" variant="danger" disabled={busy} loading={remove.isPending} onClick={()=>{if(confirm(t('Permanently delete "{name}"? Transactions and recurring payments will be kept but become uncategorized. Associated bank categorization rules will be removed. This cannot be undone.', {name:categoryLabel(value,t)})))remove.mutate(value.id,{onSuccess:onClose});}}><Trash2 className="size-4"/>{t("Delete permanently")}</Button>
      <Button type="button" className="ml-auto" disabled={busy} loading={restore.isPending} onClick={()=>restore.mutate(undefined,{onSuccess:onClose})}><RotateCcw className="size-4"/>{t("Restore category")}</Button>
    </>:<>{value&&<Button type="button" variant="secondary" disabled={busy} loading={archive.isPending} onClick={()=>archive.mutate(value.id,{onSuccess:onClose})}><Archive className="size-4"/>{t("Archive")}</Button>}<Button className="ml-auto" disabled={busy} loading={mutation.isPending}>{t("Save category")}</Button></>}</div>
  </form></Modal>;
}
