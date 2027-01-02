import { useInterface } from './Interface';
import { ArrowLeftRight, CalendarClock, CalendarDays, ChartNoAxesCombined, FolderOpen, House, Landmark, ListChecks, LogOut, Menu, Plus, ReceiptText, Settings, Shapes, Wallet, WalletCards } from 'lucide-react';
import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useMe } from '../api/queries';
import { Modal } from '../components/ui';
import { useLanguage } from '../i18n';

export function Navigation({ add, logout }: { add: () => void; logout: () => void }) {
  const { t } = useLanguage();
  const {experimental}=useInterface();
  const user = useMe().data;
  const [more, setMore] = useState(false);
  const { pathname } = useLocation();
  const daily = [
    { path: '', label: t('Overview'), icon: House },
    { path: 'transactions', label: t('Transactions'), icon: ReceiptText },
    { path: 'accounts', label: t('Accounts'), icon: experimental ? Wallet : WalletCards },
  ];
  const settings = { path: 'settings', label: t('Settings'), icon: Settings };
  const groups = [
    { label: t('Organize spending'), items: [
      { path: 'categories', label: t('Categories'), icon: Shapes },
      { path: 'projects', label: t('Project budgets'), icon: FolderOpen },
      { path: 'events', label: t('Events'), icon: CalendarDays },
      { path: 'recurring', label: t('Regular payments'), icon: CalendarClock },
    ] },
    { label: t('Assets & debts'), items: [
      { path: 'assets', label: t('Assets'), icon: ChartNoAxesCombined },
      { path: 'liabilities', label: t('Debts & loans'), icon: ArrowLeftRight },
    ] },
    ...(user?.bankingAccess ? [{ label: t('Banking'), items: [
      { path: 'banking', label: t('Bank connections'), icon: Landmark },
      ...(user.bankingEnabled ? [{ path: 'banking/reconciliation', label: t('Bank reconciliation'), icon: ListChecks }] : []),
    ] }] : []),
  ];
  function item({path, label, icon: Icon}: typeof settings) {
    const to = path ? '/app/' + path : '/app';
    return <NavLink key={path} to={to} end onClick={() => {
      setMore(false);
      if (pathname === to) window.scrollTo({top:0, behavior:'instant'});
    }}>
      <Icon aria-hidden="true" />{label}
    </NavLink>;
  }
  const secondary = groups.map(group => <div key={group.label}>
    <h2>{group.label}</h2>{group.items.map(item)}
  </div>);
  const profile = <div className="xp-user">
    <span>{user?.displayName || user?.email}</span>
    <button onClick={() => { setMore(false); logout(); }} aria-label={t('Sign out')} title={t('Sign out')}><LogOut /></button>
  </div>;
  const inMore = !daily.some(page => pathname.replace(/\/$/, '') === (page.path ? '/app/' + page.path : '/app'));
  return <>
    {experimental ? <header className="ex-brand"><img src="/brand-mark.svg" width="34" height="34" alt=""/>Spendime</header> : <aside className="xp-sidebar">
      <div className="xp-brand"><img src="/brand-mark.svg" alt="" width="34" className="bg-white rounded-lg"/>Spendime</div>
      <button className="xp-add" onClick={add}><Plus />{t('Add transaction')}</button>
      <nav aria-label={t('Primary navigation')}>{daily.map(item)}{secondary}</nav>
      <div className="xp-prefs">{item(settings)}{profile}</div>
    </aside>}
    <nav className="xp-tabs" aria-label={t('Primary navigation')}>
      {item({...daily[0]!, label:t('Home')})}
      {item({...daily[1]!, label:t('Activity')})}
      <button className="xp-add" onClick={add} aria-label={t('Quick add')}><Plus/></button>
      {item(daily[2]!)}
      <button aria-haspopup="dialog" aria-expanded={more} data-active={inMore} onClick={() => setMore(true)}><Menu/>{t('More')}</button>
    </nav>
    <Modal open={more} title="More" onClose={() => setMore(false)}>
      <nav className="xp-more" aria-label={t('More navigation')}>{item(settings)}{secondary}</nav>
      {profile}
    </Modal>
  </>;
}
