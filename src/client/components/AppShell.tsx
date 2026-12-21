import { InterfaceProvider, useInterface } from '../newInterface/Interface';
import { Navigation } from '../newInterface/Navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BarChart3, CalendarClock, CalendarDays, CircleDollarSign, FolderOpen, Landmark, LayoutDashboard, LogOut, Menu, Plus, ReceiptText, Settings, Shapes, WalletCards } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { apiRequest } from '../api/client';
import { keys, useMe } from '../api/queries';
import { QuickAdd } from '../features/QuickAdd';
import { useLanguage } from '../i18n';
import { Button, FormError, Modal } from './ui';

const primary = [{ to: '/app', label: 'Home', icon: LayoutDashboard, end: true }, { to: '/app/transactions', label: 'Transactions', icon: ReceiptText }, { to: '/app/accounts', label: 'Accounts', icon: WalletCards }];
const secondary = [{ to: '/app/projects', label: 'Projects', icon: FolderOpen }, { to: '/app/events', label: 'Events', icon: CalendarDays }, { to: '/app/assets', label: 'Assets', icon: BarChart3 }, { to: '/app/banking', label: 'Banking', icon: Landmark }, { to: '/app/liabilities', label: 'Debts & loans', icon: Landmark }, { to: '/app/recurring', label: 'Regular payments', icon: CalendarClock }, { to: '/app/categories', label: 'Categories', icon: Shapes }, { to: '/app/settings', label: 'Settings', icon: Settings }];
type NavigationItem = (typeof primary)[number] | (typeof secondary)[number];

function NavItem({ item, onClick, light = false }: { item: NavigationItem; onClick?: () => void; light?: boolean }) {
  const { t } = useLanguage();
  return <NavLink onClick={onClick} to={item.to} end={'end' in item ? item.end : undefined} className={({ isActive }) => `control-press group flex min-h-11 items-center gap-3 rounded-2xl px-3.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent active:scale-[.985] ${light ? isActive ? 'bg-brand text-white shadow-sm' : 'text-muted hover:bg-brand/[.07] hover:text-ink' : isActive ? 'bg-white text-brand shadow-[0_7px_18px_rgba(0,0,0,.12)]' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}><item.icon className="size-[1.15rem] transition-transform group-hover:scale-105" /><span>{t(item.label)}</span></NavLink>;
}

export function AppShell() {
  const id = useMe().data?.id ?? '';
  return <InterfaceProvider key={id} userId={id}><Shell /></InterfaceProvider>;
}

function Shell() {
  const { isNew } = useInterface();
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!isNew || !viewport) return;
    const update = () => setKeyboard(viewport.scale === 1 && window.innerHeight - viewport.height > 120);
    update();
    viewport.addEventListener('resize', update);
    return () => viewport.removeEventListener('resize', update);
  }, [isNew]);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timeout = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timeout);
  }, [saved]);
  const me = useMe();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }, [pathname]);
  const queryClient = useQueryClient();
  const [quick, setQuick] = useState(false);
  const [more, setMore] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const { t } = useLanguage();
  const logout = useMutation({ mutationFn: () => apiRequest('/api/auth/logout', { method: 'POST' }), onSuccess: () => { queryClient.clear(); queryClient.setQueryData(keys.me, null); navigate('/login', { replace: true }); } });
  const requestLogout = () => { logout.reset(); setMore(false); setConfirmLogout(true); };
  const closeLogout = () => { if (!logout.isPending) setConfirmLogout(false); };

  const visibleSecondary = secondary.filter((item) => item.to !== '/app/banking' || me.data?.bankingAccess);
  return <div data-keyboard={isNew && keyboard || undefined} className={isNew ? 'xp xp-shell' : 'min-h-dvh lg:grid lg:grid-cols-[268px_1fr]'}>
    {isNew ? <Navigation add={() => { setSaved(false); setQuick(true); }} logout={requestLogout}/> : <aside className="app-sidebar fixed inset-y-0 left-0 hidden w-[268px] flex-col overflow-hidden bg-brand px-4 safe-top safe-bottom lg:flex">
      <div aria-hidden="true" className="pointer-events-none absolute -right-28 -top-20 size-72 rounded-full border border-white/[.06] bg-white/[.025]" />
      <div className="relative mb-8 flex items-center gap-3 px-2 text-lg font-bold tracking-tight text-white"><span className="grid size-11 place-items-center rounded-2xl bg-white/10 shadow-inner ring-1 ring-white/10"><CircleDollarSign /></span>Spendime</div>
      <Button variant="secondary" className="mb-4 bg-white/10 text-white hover:bg-white/20" onClick={()=>setQuick(true)}><Plus className="size-4"/>{t("Add transaction")}</Button><nav className="relative mb-3 grid min-h-0 gap-1 overflow-y-auto" aria-label={t("Primary navigation")}><p className="px-3 py-2 text-xs font-semibold uppercase tracking-wider text-white/70">{t("Everyday money")}</p>{primary.map((item) => <NavItem key={item.to} item={item} />)}<p className="mt-5 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-white/70">{t("Organize & plan")}</p>{visibleSecondary.map((item) => <NavItem key={item.to} item={item} />)}</nav>
      <div className="relative mt-auto rounded-2xl border border-white/[.08] bg-white/[.06] p-3.5 text-white shadow-inner"><p className="truncate text-sm font-semibold">{me.data?.displayName}</p><p className="mt-0.5 truncate text-xs text-white/70">{me.data?.email}</p><Button variant="danger" onClick={requestLogout} className="logout-button mt-3 w-full"><LogOut className="size-4" />{t("Sign out")}</Button></div>
    </aside>}
    <a href="#main-content" className="skip-link">{t("Skip to content")}</a>
    <main id="main-content" tabIndex={-1} className={isNew ? 'xp-main' : 'app-main min-w-0 lg:col-start-2'}><div className={isNew ? 'xp-content' : 'animate-enter mx-auto max-w-[1380px] px-4 safe-top sm:px-6 lg:px-9 lg:pt-8 xl:px-12'}><Outlet /></div></main>
    {!isNew && <><nav aria-label={t("Primary navigation")} className="app-mobile-nav fixed inset-x-2 bottom-2 grid grid-cols-5 rounded-[1.35rem] border border-white/70 bg-surface/[.92] px-1.5 pb-[max(.25rem,env(safe-area-inset-bottom))] pt-1.5 shadow-[0_12px_42px_rgba(18,42,43,.2)] backdrop-blur-xl lg:hidden">
      {primary.slice(0, 2).map((item) => <MobileItem key={item.to} item={item} />)}
      <button onClick={() => setQuick(true)} className="control-press mx-auto -mt-5 grid size-[3.15rem] place-items-center rounded-full bg-accent text-white shadow-[0_10px_24px_rgba(208,111,75,.38)] ring-[5px] ring-canvas outline-none hover:bg-accent/90 focus-visible:ring-accent/30 active:scale-95" aria-label={t('Quick add')}><Plus className="size-5" /></button>
      <MobileItem item={primary[2]!} />
      <button onClick={() => setMore(true)} aria-haspopup="dialog" aria-expanded={more} className={`control-press flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold outline-none hover:bg-brand/[.05] focus-visible:ring-2 focus-visible:ring-accent active:scale-95 ${visibleSecondary.some(item=>pathname.startsWith(item.to)) ? 'bg-brand/[.055] text-accent' : 'text-muted'}`}><Menu className="size-[1.15rem]" />{t('More')}</button>
    </nav>
    <Modal open={more} onClose={() => setMore(false)} title={t('More')} description={t('Accounts, planning, and preferences.')}><nav className="grid gap-1.5" aria-label={t("More navigation")}>{visibleSecondary.map((item) => <NavItem key={item.to} item={item} light onClick={() => setMore(false)} />)}</nav><div className="mt-4 border-t border-brand/10 pt-4"><p className="truncate text-sm font-semibold">{me.data?.displayName}</p><p className="mt-1 truncate text-xs text-muted">{me.data?.email}</p><Button variant="danger" className="logout-button mt-3 w-full" onClick={requestLogout}><LogOut className="size-4" />{t("Sign out")}</Button></div></Modal>
    </>}
    {isNew && saved && <p className="xp-toast" role="status">{t('Transaction saved')}</p>}
    <Modal open={confirmLogout} onClose={closeLogout} closeDisabled={logout.isPending} title="Sign out of Spendime?" description="You’ll need to sign in again to access your finances.">
      <div className="grid gap-4"><FormError error={logout.error} /><div className="modal-actions"><Button variant="secondary" className="flex-1" disabled={logout.isPending} onClick={closeLogout}>{t("Stay signed in")}</Button><Button variant="danger" className="logout-button flex-1" loading={logout.isPending} onClick={() => { if (!logout.isPending) logout.mutate(); }}><LogOut className="size-4" />{t("Confirm sign out")}</Button></div></div>
    </Modal>
    {quick && <QuickAdd open onSaved={() => setSaved(true)} onClose={() => setQuick(false)} />}
  </div>;
}

function MobileItem({ item }: { item: (typeof primary)[number] }) {
  const { t } = useLanguage();
  return <NavLink to={item.to} end={'end' in item ? item.end : undefined} className={({ isActive }) => `control-press relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent active:scale-95 ${isActive ? 'bg-brand/[.055] text-accent' : 'text-muted hover:bg-brand/[.04] hover:text-ink'}`}><item.icon className="size-[1.15rem]" /><span>{t(item.label)}</span></NavLink>;
}
