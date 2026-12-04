'use client';

import React, { createContext, useContext } from 'react';

export interface OwnerWindowContextValue {
  ownerDocument: Document | null;
  ownerWindow: Window | null;
}

const OwnerWindowContext = createContext<OwnerWindowContextValue>({
  ownerDocument: typeof document !== 'undefined' ? document : null,
  ownerWindow: typeof window !== 'undefined' ? window : null
});

export function OwnerWindowProvider({
  ownerDocument,
  ownerWindow,
  children
}: OwnerWindowContextValue & { children: React.ReactNode }) {
  return (
    <OwnerWindowContext.Provider value={{ ownerDocument, ownerWindow }}>
      {children}
    </OwnerWindowContext.Provider>
  );
}

export function useOwnerWindow(): OwnerWindowContextValue {
  const ctx = useContext(OwnerWindowContext);
  if (ctx.ownerDocument || ctx.ownerWindow) return ctx;
  return {
    ownerDocument: typeof document !== 'undefined' ? document : null,
    ownerWindow: typeof window !== 'undefined' ? window : null
  };
}
