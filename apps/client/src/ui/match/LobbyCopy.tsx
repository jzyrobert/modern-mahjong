import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { copyText } from '../../copyText';
import { ManualCopyDialog } from '../ManualCopyDialog';

interface LobbyClipboard {
  copiedText: string | null;
  copy: (text: string | null) => void;
}

// LobbyPreview can also be shown without a match code on the home screen.
const Context = createContext<LobbyClipboard>({ copiedText: null, copy: () => {} });

export function useLobbyCopy() {
  return useContext(Context);
}

/** One confirmation across the code, invite link and LAN links. Keep the
 * fallback available even if the phone changes orientation mid-copy. */
export function LobbyCopyProvider({ children, glass }: { children: ReactNode; glass: boolean }) {
  const request = useRef(0);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);

  useEffect(() => {
    if (!copiedText) return;
    const timer = setTimeout(() => setCopiedText(null), 1500);
    return () => clearTimeout(timer);
  }, [copiedText]);

  const copy = async (text: string | null) => {
    if (!text) return;
    const id = ++request.current;
    setCopiedText(null);
    const ok = await copyText(text);
    if (id !== request.current) return;
    if (ok) setCopiedText(text);
    else setManual(text);
  };

  return (
    <Context.Provider value={{ copiedText, copy }}>
      {children}
      {manual !== null && (
        <ManualCopyDialog
          testID="lobby-copy-manual"
          glass={glass}
          value={manual}
          onClose={() => setManual(null)}
        />
      )}
    </Context.Provider>
  );
}
