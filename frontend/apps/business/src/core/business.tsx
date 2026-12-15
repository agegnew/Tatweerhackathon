'use client';

// The selected business: its membership (role, effective permissions, branch scope), the business itself, the
// branches in the member's scope and the active branch. Mounted by app/(workspace)/[businessId]/layout.tsx with
// key={businessId}, so switching business remounts everything below: nothing from business A survives into B.
// Tenant ids always come from here (the URL id is only trusted after the membership check).
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Branch, Business, Membership, Verification } from '@liwa/api-client';
import { membershipFor } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { toast } from '@liwa/ui';
import { api, errorStatus } from './api';
import { coreCopy } from './copy';
import { canSeeSection, sectionForPath, type BusinessRole, type SectionId } from './permissions';
import { useQuery, type QueryOptions, type QueryState } from './query';
import { useSession } from './session';
import { LAST_BUSINESS_KEY, LOST_BUSINESS_KEY, readBiz, writeBiz } from './storage';

export type BusinessStatus = Business['status'];

export interface BusinessContextValue {
  businessId: string;
  regionId: string;
  business: Business;
  status: BusinessStatus;
  isDemo: boolean;
  isVerified: boolean;
  /** DRAFT again because the review team asked for more information (the "needs changes" state). */
  needsChanges: boolean;
  membership: Membership;
  role: BusinessRole;
  allBranches: boolean;
  branchIds: string[];
  /** The member's effective permissions. */
  permissions: ReadonlySet<string>;
  can: (permission: string) => boolean;
  canAny: (...permissions: string[]) => boolean;
  canSee: (section: SectionId) => boolean;
  /** Branches in the member's scope (every status). */
  branches: Branch[];
  activeBranchId: string | null;
  activeBranch: Branch | null;
  setActiveBranchId: (branchId: string) => void;
  /** Review submissions, newest first (undefined without business.verification.read or while loading). */
  verifications: Verification[] | undefined;
  setBusiness: (business: Business) => void;
  reloadBusiness: () => Promise<Business | null>;
  upsertBranch: (branch: Branch) => void;
  reloadBranches: () => Promise<void>;
  reloadVerifications: () => Promise<void>;
  /** After a 404 on a business-scoped call: re-read access (the member may have been removed). */
  recheckAccess: () => void;
}

const BusinessContext = createContext<BusinessContextValue | null>(null);

/** The selected business. Only inside /business/[businessId]/… */
export function useBusiness(): BusinessContextValue {
  const ctx = useContext(BusinessContext);
  if (!ctx) throw new Error('useBusiness must be used inside the business workspace');
  return ctx;
}

/** Alias used by the catalog spec. Same value as useBusiness(). */
export const useBusinessContext = useBusiness;

/** The business, or null outside a workspace (shared components that also render on the picker). */
export function useOptionalBusiness(): BusinessContextValue | null {
  return useContext(BusinessContext);
}

/**
 * A read scoped to the current business: the cache key starts with the business id, and a 404 re-checks access.
 *   const orders = useBusinessQuery(['orders', status], (signal) => api.get(`/businesses/${businessId}/orders`, { signal }));
 * Pass `null` as parts to skip (e.g. the member lacks the permission).
 */
export function useBusinessQuery<T>(
  parts: ReadonlyArray<string | number | boolean | null | undefined> | null,
  fn: (signal: AbortSignal) => Promise<T>,
  options: QueryOptions = {},
): QueryState<T> {
  const { businessId, recheckAccess } = useBusiness();
  const key = parts === null ? null : [businessId, ...parts.map((p) => String(p ?? ''))].join('|');
  return useQuery<T>(key, fn, {
    ...options,
    onError: (err) => {
      if (errorStatus(err) === 404) recheckAccess();
      options.onError?.(err);
    },
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BusinessGate =
  | { phase: 'invalid' }
  | { phase: 'not-member' }
  | { phase: 'loading'; membership: Membership }
  | { phase: 'error'; error: unknown; retry: () => void }
  | { phase: 'ready'; value: BusinessContextValue };

function membershipSignature(m: Membership | undefined): string {
  if (!m) return '';
  return [m.role, m.allBranches ? 'all' : [...m.branchIds].sort().join(','), [...m.permissions].sort().join(',')].join('|');
}

function pickActiveBranch(branches: Branch[], saved: string | null): string | null {
  if (saved && branches.some((b) => b.id === saved)) return saved;
  if (branches.length === 0) return null;
  return (branches.find((b) => b.status === 'ACTIVE') ?? branches[0]).id;
}

/**
 * Loads the business behind a URL id, in this order: id format → ACTIVE membership (no business call before it: a
 * non-member would get 404 anyway) → business + branches in parallel. Used by the workspace shell.
 */
export function useBusinessGate(businessId: string): BusinessGate {
  const router = useRouter();
  const pathname = usePathname();
  const { locale } = useLocale();
  const t = useT(coreCopy);
  const { access, refreshAccess } = useSession();
  const valid = UUID.test(businessId);
  const membership = valid ? membershipFor(access, businessId) : undefined;
  const hasMembership = !!membership;

  const [business, setBusinessState] = useState<Business | null>(null);
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [activeBranchId, setActiveBranchState] = useState<string | null>(null);

  // First load (and retries). Only once the membership is known.
  useEffect(() => {
    if (!hasMembership) return;
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      api.get<{ data: Business }>(`/businesses/${businessId}/management`, { signal }),
      api.get<{ data: Branch[] }>(`/businesses/${businessId}/management/branches`, { signal, query: { limit: 100 } }),
    ]).then(
      ([b, br]) => {
        if (signal.aborted) return;
        setBusinessState(b.data);
        setBranches(br.data);
        setActiveBranchState(pickActiveBranch(br.data, readBiz(`${businessId}.branch`)));
        setError(null);
        writeBiz(LAST_BUSINESS_KEY, businessId, 'local');
      },
      (err: unknown) => {
        if (signal.aborted) return;
        if (errorStatus(err) === 404) void refreshAccess();
        setError(err);
      },
    );
    return () => controller.abort();
  }, [businessId, hasMembership, attempt, refreshAccess]);

  const reloadBusiness = useCallback(async (): Promise<Business | null> => {
    try {
      const b = (await api.get<{ data: Business }>(`/businesses/${businessId}/management`)).data;
      setBusinessState(b);
      return b;
    } catch (err) {
      if (errorStatus(err) === 404) void refreshAccess();
      return null;
    }
  }, [businessId, refreshAccess, setBusinessState]);

  const reloadBranches = useCallback(async () => {
    try {
      const br = (await api.get<{ data: Branch[] }>(`/businesses/${businessId}/management/branches`, { query: { limit: 100 } })).data;
      setBranches(br);
      setActiveBranchState((current) => pickActiveBranch(br, current));
    } catch (err) {
      if (errorStatus(err) === 404) void refreshAccess();
    }
  }, [businessId, refreshAccess, setBranches, setActiveBranchState]);

  // The review decision arrives from the admin app: re-read the business when the merchant comes back to the tab.
  useEffect(() => {
    if (!hasMembership) return;
    let last = Date.now();
    const onFocus = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 10_000) return;
      last = Date.now();
      void reloadBusiness();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [hasMembership, reloadBusiness]);

  // Review history (for the "changes requested" state and the review card).
  const status = business?.status;
  const canReadReview = !!membership?.permissions.includes('business.verification.read');
  const verificationQuery = useQuery<Verification[]>(
    canReadReview && status ? `${businessId}|verifications|${status}` : null,
    async (signal) => (await api.get<{ data: Verification[] }>(`/businesses/${businessId}/verifications`, { signal, query: { limit: 50 } })).data,
  );
  const reloadVerificationQuery = verificationQuery.reload;
  const reloadVerifications = useCallback(async () => reloadVerificationQuery(), [reloadVerificationQuery]);

  // Access changed under us (refreshAccess after focus, the 60 s tick or a 403).
  const signature = membershipSignature(membership);
  const previous = useRef<{ signature: string; name: string } | null>(null);
  const businessName = business ? pickText(business.name, locale).text : '';
  useEffect(() => {
    const before = previous.current;
    if (signature) {
      previous.current = { signature, name: businessName || before?.name || '' };
      if (before && before.signature && before.signature !== signature) {
        toast.info(t('access.changed'));
        const section = sectionForPath(pathname, businessId);
        if (section && membership && !canSeeSection(membership.permissions, section.id)) router.replace(`/${businessId}`);
      }
      return;
    }
    if (before?.signature && access) {
      // The membership disappeared (removed from the team, or the business was archived).
      writeBiz(LOST_BUSINESS_KEY, before.name);
      router.replace('/');
    }
  }, [signature, access, businessId, businessName, membership, pathname, router, t]);

  const recheckAccess = useCallback(() => {
    void refreshAccess();
  }, [refreshAccess]);

  const setActiveBranchId = useCallback(
    (id: string) => {
      setActiveBranchState(id);
      writeBiz(`${businessId}.branch`, id);
    },
    [businessId, setActiveBranchState],
  );

  const upsertBranch = useCallback((b: Branch) => {
    setBranches((list) => {
      if (!list) return [b];
      const i = list.findIndex((x) => x.id === b.id);
      if (i === -1) return [...list, b];
      const next = list.slice();
      next[i] = b;
      return next;
    });
    setActiveBranchState((current) => current ?? b.id);
  }, [setBranches, setActiveBranchState]);

  const value = useMemo<BusinessContextValue | null>(() => {
    if (!membership || !business || !branches) return null;
    const permissions = new Set(membership.permissions);
    const verifications = canReadReview ? verificationQuery.data : undefined;
    const latest = verifications?.[0];
    return {
      businessId,
      regionId: business.regionId,
      business,
      status: business.status,
      isDemo: !!(business as Business & { isDemo?: boolean }).isDemo,
      isVerified: business.status === 'VERIFIED',
      needsChanges: business.status === 'DRAFT' && latest?.status === 'NEEDS_INFORMATION',
      membership,
      role: membership.role,
      allBranches: membership.allBranches,
      branchIds: membership.branchIds,
      permissions,
      can: (p) => permissions.has(p),
      canAny: (...ps) => ps.some((p) => permissions.has(p)),
      canSee: (section) => canSeeSection(permissions, section),
      branches,
      activeBranchId,
      activeBranch: branches.find((b) => b.id === activeBranchId) ?? null,
      setActiveBranchId,
      verifications,
      setBusiness: setBusinessState,
      reloadBusiness,
      upsertBranch,
      reloadBranches,
      reloadVerifications,
      recheckAccess,
    };
  }, [
    setBusinessState,
    membership,
    business,
    branches,
    canReadReview,
    verificationQuery.data,
    businessId,
    activeBranchId,
    setActiveBranchId,
    reloadBusiness,
    upsertBranch,
    reloadBranches,
    reloadVerifications,
    recheckAccess,
  ]);

  if (!valid) return { phase: 'invalid' };
  if (!membership) return { phase: 'not-member' };
  if (error && !value) return { phase: 'error', error, retry: () => setAttempt((n) => n + 1) };
  if (!value) return { phase: 'loading', membership };
  return { phase: 'ready', value };
}

/** Provides an already loaded business (the workspace shell renders it once the gate is ready). */
export function BusinessProvider({ value, children }: { value: BusinessContextValue; children: ReactNode }) {
  return <BusinessContext.Provider value={value}>{children}</BusinessContext.Provider>;
}
