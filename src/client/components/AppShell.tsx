import { InterfaceProvider, useInterface } from '../newInterface/Interface';
import { Navigation } from '../newInterface/Navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { apiRequest } from '../api/client';
import { keys, useMe } from '../api/queries';
import { QuickAdd } from '../features/QuickAdd';
import { useLanguage } from '../i18n';
import { Button, FormError, Modal } from './ui';

export function AppShell() {
  const id = useMe().data?.id ?? '';
  return <InterfaceProvider key={id} userId={id}><Shell /></InterfaceProvider>;
}

function Shell() {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setKeyboard(viewport.scale === 1 && window.innerHeight - viewport.height > 120);
    update();
    viewport.addEventListener('resize', update);
    return () => viewport.removeEventListener('resize', update);
  }, []);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timeout = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timeout);
  }, [saved]);
  const { experimental } = useInterface();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }, [pathname]);
  const queryClient = useQueryClient();
  const [quick, setQuick] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const { t } = useLanguage();
  const logout = useMutation({ mutationFn: () => apiRequest('/api/auth/logout', { method: 'POST' }), onSuccess: () => { queryClient.clear(); queryClient.setQueryData(keys.me, null); navigate('/login', { replace: true }); } });
  const requestLogout = () => { logout.reset(); setConfirmLogout(true); };
  const closeLogout = () => { if (!logout.isPending) setConfirmLogout(false); };

  return <div data-keyboard={keyboard || undefined} className={experimental?'xp xp-shell experimental':'xp xp-shell'}>
    {<Navigation add={() => { setSaved(false); setQuick(true); }} logout={requestLogout}/>}
    <a href="#main-content" className="skip-link">{t("Skip to content")}</a>
    <main id="main-content" tabIndex={-1} className={'xp-main'}><div className={'xp-content'}><Outlet context={requestLogout}/></div></main>
    {saved && <p className="xp-toast" role="status">{t('Transaction saved')}</p>}
    <Modal open={confirmLogout} onClose={closeLogout} closeDisabled={logout.isPending} title="Sign out of Spendime?" description="You’ll need to sign in again to access your finances.">
      <div className="grid gap-4"><FormError error={logout.error} /><div className="modal-actions"><Button variant="secondary" className="flex-1" disabled={logout.isPending} onClick={closeLogout}>{t("Stay signed in")}</Button><Button variant="danger" className="logout-button flex-1" loading={logout.isPending} onClick={() => { if (!logout.isPending) logout.mutate(); }}><LogOut className="size-4" />{t("Confirm sign out")}</Button></div></div>
    </Modal>
    {quick && <QuickAdd open onSaved={() => setSaved(true)} onClose={() => setQuick(false)} />}
  </div>;
}
