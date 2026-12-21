import { createContext, useContext, useState, type ReactNode } from 'react';

type Mode = 'classic' | 'experimental';
type Preference = {
  experimental: boolean;
  temporary: boolean;
  choose: (mode: Mode) => void;
};

const Interface = createContext<Preference>({ experimental: false, temporary: false, choose: () => {} });
export const useInterface = () => useContext(Interface);

export function InterfaceProvider({ userId, children }: { userId: string; children: ReactNode }) {
  // A shared browser may have several Spendime users. Never store session or ledger data here.
  const key = 'spendime.interface.' + userId;
  const [experimental, setExperimental] = useState(() => {
    try { return localStorage.getItem(key) === 'experimental'; }
    catch { return false; }
  });
  const [temporary, setTemporary] = useState(false);
  function choose(mode: Mode) {
    setExperimental(mode === 'experimental');
    try {
      localStorage.setItem(key, mode);
      setTemporary(false);
    } catch { setTemporary(true); }
  }
  return <Interface.Provider value={{ experimental, temporary, choose }}>{children}</Interface.Provider>;
}
