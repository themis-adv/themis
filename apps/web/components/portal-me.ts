'use client';

import { createContext, useContext } from 'react';

export type PortalMe = { name: string; email: string; organization: string };
export const MeCtx = createContext<PortalMe | null>(null);
export const usePortalMe = () => useContext(MeCtx)!;
