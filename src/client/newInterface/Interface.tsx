import { createContext, useContext, useState, type ReactNode } from 'react';

type Mode = 'new' | 'old';
type Preference = {
  isNew: boolean;
  temporary: boolean;
  choose: (mode: Mode) => void;
};

// Shared controls outside the signed-in shell keep their original presentation.
const Interface = createContext<Preference>({ isNew: false, temporary: false, choose: () => {} });
export const useInterface = () => useContext(Interface);

function readMode(key: string): Mode {
  try {
    const saved = localStorage.getItem(key);
    // Keep explicit choices from the original selector. Missing and unknown values use New.
    return saved === 'classic' || saved === 'old' ? 'old' : 'new';
  } catch { return 'new'; }
}

export function InterfaceProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const key = 'spendime.interface.' + userId;
  const [mode, setMode] = useState(() => readMode(key));
  const [temporary, setTemporary] = useState(false);
  function choose(next: Mode) {
    setMode(next);
    try {
      localStorage.setItem(key, next);
      setTemporary(false);
    } catch { setTemporary(true); }
  }
  return <Interface.Provider value={{ isNew: mode === 'new', temporary, choose }}>{children}</Interface.Provider>;
}
