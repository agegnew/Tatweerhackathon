'use client';

// Links without a `next` dependency: the app passes its router link once (`<UiProvider linkComponent={Link}>`), and
// components that render links use it. Business and admin pass `next/link`, so their basePath is added automatically.
// Without a provider (or with `external`), a plain <a> is used: always use plain <a> for links into another app.
import { createContext, useContext, type ElementType, type ReactNode } from 'react';

const LinkContext = createContext<ElementType>('a');

export interface UiProviderProps {
  /** The app's link component, e.g. `next/link`'s default export. */
  linkComponent: ElementType;
  children: ReactNode;
}

export function UiProvider({ linkComponent, children }: UiProviderProps) {
  return <LinkContext.Provider value={linkComponent}>{children}</LinkContext.Provider>;
}

/** The link component to render for `href`; a plain <a> when `external` (another app or another site). */
export function useLinkComponent(external?: boolean): ElementType {
  const Link = useContext(LinkContext);
  return external ? 'a' : Link;
}
