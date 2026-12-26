import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AppDialog, LabelledButton } from './controls';

export interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
}
export type Ask = (request: ConfirmRequest) => Promise<boolean>;

const ConfirmContext = createContext<Ask>(async () => false);
export const useAsk = (): Ask => useContext(ConfirmContext);

/** One in-app question at a time. Browser prompts are blocked in some embedded views. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<{
    request: ConfirmRequest;
    resolve: (answer: boolean) => void;
  } | null>(null);
  const ask = useCallback<Ask>(
    (request) =>
      new Promise((resolve) => {
        setOpen((previous) => {
          previous?.resolve(false);
          return { request, resolve };
        });
      }),
    [],
  );
  const answer = (value: boolean) => {
    open?.resolve(value);
    setOpen(null);
  };
  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {open && (
        <div className="mealbook-ui mealbook-ui--overlay">
          <AppDialog open onClose={() => answer(false)} labelledBy="confirm-title">
            <section className="mb-dialog__surface">
              <h2 id="confirm-title">{open.request.title}</h2>
              <p>{open.request.body}</p>
              <footer>
                <LabelledButton className="mb-button--quiet" onClick={() => answer(false)}>
                  {open.request.cancelLabel ?? 'Cancel'}
                </LabelledButton>
                <LabelledButton onClick={() => answer(true)}>
                  {open.request.confirmLabel}
                </LabelledButton>
              </footer>
            </section>
          </AppDialog>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
