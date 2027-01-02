import { createContext, useContext, useState, type ReactNode } from 'react';

type Mode = 'new' | 'experimental';
type Preference = {
  signedIn: boolean; experimental: boolean;
  temporary: boolean;
  choose: (mode: Mode) => void;
};

// Shared controls outside the signed-in shell keep their original presentation.
const Interface = createContext<Preference>({ signedIn: false, experimental: false, temporary: false, choose: () => {} });
export const useInterface = () => useContext(Interface);

function readMode(key: string): Mode {
  try { if (localStorage.getItem(key) === 'new') return 'new'; } catch { /* session only */ }
  return 'experimental';
}

export function InterfaceProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const key = 'spendime.interface.v2.' + userId;
  const [mode, setMode] = useState(() => readMode(key));
  const [temporary, setTemporary] = useState(false);
  function choose(next: Mode) {
    setMode(next);
    try {
      localStorage.setItem(key, next);
      setTemporary(false);
    } catch { setTemporary(true); }
  }
  return <Interface.Provider value={{ signedIn: true, experimental: mode === 'experimental', temporary, choose }}>{children}</Interface.Provider>;
}
