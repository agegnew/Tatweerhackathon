# 03 — Roles, permissions and ownership

**Status:** DESIGN-BASELINE implementing the agreed business independence and team roles. API authorization is enforced by the backend. Hiding a button is not an access control.

## 1. Permission model

A person has one platform identity and can hold several independent memberships. The same person can buy as a customer, own Business A and work at a branch of Business B. Every privileged action identifies the acting business/region and is checked against the corresponding membership. A global `isMerchant` flag is insufficient.

An authorization decision requires all of:

1. A valid authenticated session when the operation is not public.
2. An active membership or ownership relation for the requested scope.
3. The required permission, including branch restrictions where applicable.
4. A resource that actually belongs to that scope.
5. A permitted resource state and any required recent verification.

The backend does not trust a user ID, business ID, role or amount merely because it arrived in a request. Resource queries and mutations are scoped, not fetched globally and conditionally hidden afterward. Background jobs and WebSocket subscriptions use the same ownership rules.

## 2. Roles

| Role | Scope | Default purpose |
| --- | --- | --- |
| Guest | Public data plus their own bound guest checkout session | Browse, build route preview, make permitted guest purchase |
| Customer | Own profile, orders, passport, reviews and consent | Retain purchases and relationships |
| Business owner | One owned business and its authorized locations | Control catalog, staff, offers, fulfillment and business settings |
| Business manager | One business, optionally specified branches | Delegate selected daily operations without ownership or payout authority |
| Business staff | Assigned branch/business operations | Create sales, confirm permitted manual payment, fulfill orders and verify visits |
| Community admin | One or more expressly assigned regions | Verify businesses, moderate regional content, coordinate campaigns and view aggregate results |
| Platform admin | Explicit platform operational permissions | Manage region assignments, incidents, configuration and support controls |

One business has one accountable owner in the baseline. Ownership transfer is a separate audited workflow requiring the existing owner's recent authentication and the new owner's acceptance. It does not consist of changing an arbitrary `ownerUserId`. An unresolved ownership dispute goes through support, documented evidence and controlled review. Never remove the last accountable owner through a normal staff-removal action.

## 3. Business permission matrix

**Allow** means included in the role's default permission set. **Grant** means the owner must explicitly delegate it. **No** means unavailable to that role through ordinary business membership.

| Capability | Owner | Manager | Staff | Important restriction |
| --- | --- | --- | --- | --- |
| Edit profile and public contact information | Allow | Grant | No | Cannot edit verification outcome |
| Edit assigned branch hours/location | Allow | Grant | No | Changes are audited; private address visibility separate |
| Create/edit/archive products and variants | Allow | Grant | No | Historical order snapshots immutable |
| Change prices | Allow | Grant | No | Affects new quotes only |
| Adjust inventory | Allow | Grant | Grant | Reason required; cannot undercut active reservations |
| Upload/publish media and Live Liwa posts | Allow | Grant | No | Subject to moderation and expiry |
| Create business offers/reward definitions | Allow | Grant | No | Funding and capacity required |
| Start a sale and open checkout | Allow | Allow | Allow | Assigned location only |
| Confirm cash received | Allow | Allow | Grant | Must be explicitly enabled; actor recorded |
| Confirm an external-terminal sale | Allow | Allow | Grant | Terminal reference required; merchant-confirmed assurance |
| Mark provider payment successful | No | No | No | Provider/reconciliation process only |
| View/prepare/complete assigned orders | Allow | Allow | Grant | Appropriate state/evidence required |
| Request or execute refund | Allow | Grant | No | Original method; evidence and limits enforced |
| Verify a visit or experience | Allow | Grant | Grant | Approved protocol and location; no arbitrary purchase stamps |
| Confirm valid reward redemption | Allow | Grant | Grant | Grant must be reserved and eligible for this merchant |
| Join community campaign/change commitments | Allow | Grant | No | Delegate must include financial-commitment permission |
| View detailed financial reports | Allow | Grant | No | Own business only |
| View basic shift totals | Allow | Allow | Grant | Assigned location and period |
| Invite/revoke ordinary employees | Allow | Grant | No | Cannot grant permissions the actor lacks |
| Assign financial permissions | Allow | No | No | Separate from ordinary staff invitation |
| Transfer business ownership | Allow | No | No | Dedicated acceptance and recovery process |
| Change provider payout destination | Allow | No | No | Provider verification and recent authentication |
| Read marketing consent status | Allow | Grant | No | Status does not grant unrestricted contact export |
| Export all regional customer contacts | No | No | No | No such merchant permission |

Managers and staff receive no capability through their title alone beyond the explicitly listed defaults. The owner sees the actual grants when inviting an employee. Branch-restricted membership cannot be broadened by supplying another branch ID.

## 4. Customer and guest permissions

| Action | Guest | Authenticated customer |
| --- | --- | --- |
| Read verified public businesses, products, media, map and events | Yes | Yes |
| Preview a suggested route | Yes, subject to rate limit | Yes |
| Start a permitted checkout payment | Own bound guest session | Own bound account session |
| See their receipt | Possession-bound receipt access | Own order |
| Persist passport/stamps | Claim requires verified login | Yes, when eligible |
| Follow a business or save server-side preferences | Login required | Own relationship only |
| Leave/edit a review | Login and valid order claim required | Own qualifying transaction |
| View another customer's order or passport | No | No |
| Confirm cash/terminal receipt | No | No |
| Redeem another person's reward | No | No |
| Manage marketing permissions | No account enrollment by implication | Own channel/sender choices |
| Request account data/export/deletion | Verify identity first | Own account through supported workflow |

An order number, a screenshot of a paid screen or a public storefront QR is never sufficient to claim another person's order. Guest checkout uses a bound session and a separate single-use receipt claim secret. A customer cannot transfer an order already claimed by another account through the public claim endpoint.

## 5. Community and platform administration

| Capability | Community admin | Platform admin |
| --- | --- | --- |
| Review business application | Assigned region | Explicit support/escalation permission |
| Request verification corrections | Assigned region | Explicit support permission |
| Approve/reject/suspend business | Assigned region; reason and audit | Explicit escalation permission |
| Edit merchant's product prices or payout terms | No | No ordinary permission |
| Hide prohibited content or review | Assigned region with policy reason | Authorized moderation scope |
| Delete a negative review on merchant request | No | No |
| Create community campaign | Assigned region | Assigned operator role only |
| Accept a merchant campaign commitment | No, cannot impersonate merchant | No ordinary permission |
| View regional aggregate analytics | Assigned region | Authorized analytics scope |
| Read raw customer contacts across all merchants | No default access | No default access |
| Manage admin region assignments | No | Explicit identity-admin permission |
| Repair a data inconsistency | Open support case only | Controlled tool with reason and evidence |
| Create money or mark provider payment successful | No | No ordinary permission |

Administrative access is not an unrestricted database editor. A controlled repair creates an audit event, identifies the operator and support case, and preserves the previous state. A repair cannot mint cash, bypass a provider or silently award an economically funded reward. Production break-glass access, if implemented, must be narrowly scoped and reviewed as described in [security](14-SECURITY.md).

An administrator affiliated with a merchant must not approve that merchant's verification or resolve its own financial dispute. Reassign the case to an authorized independent operator. In a two-person prototype, seed a fictional verified merchant and label it as demonstration data rather than claiming independent live verification occurred.

## 6. Business lifecycle and authorization effects

| State | Owner actions | Public/customer behavior |
| --- | --- | --- |
| `DRAFT` | Edit profile, catalog, location and application | Not public or sellable |
| `PENDING_REVIEW` | Read review state; edit requested material through versioned submission | Not public or sellable |
| `VERIFIED` | Publish and operate within permissions | Public and sellable when location/products eligible |
| `REJECTED` | Read reason, correct and resubmit | Not public or sellable |
| `SUSPENDED` | Read reason, appeal, handle authorized existing obligations | No new discovery/checkout; existing customers receive support path |
| `ARCHIVED` | Read retained records; recover through defined support if permitted | No new sales; historical receipts remain available |

Suspension does not erase order history or avoid obligations to customers. Existing fulfillment, refunds and dispute handling can remain accessible through a limited operational mode, with the suspension reason determining restrictions. New reward grants or campaign participation are blocked unless explicitly resolved by the operator.

## 7. Invitations, revocation and sessions

Invitations are addressed to a verified contact, expire and are accepted while authenticated. The invited person sees the business and granted responsibilities before joining. A stale invitation cannot restore revoked access. Role changes invalidate cached authorization promptly; the backend rechecks membership on sensitive writes.

Revoking an employee blocks future actions without changing their past sale records. Their historical audit actor remains identifiable to authorized operators. A suspended membership cannot keep receiving live updates from a previously joined socket room. Account recovery does not grant merchant ownership merely because a replacement phone number can receive an OTP; recovery of protected ownership requires the documented evidence workflow.

## 8. Data boundaries

Owners see their own orders and the operational customer details needed to fulfill them. A cross-merchant Liwa Box reveals to each merchant only its own lines and fulfillment instructions. A packing operator sees the information required for its assigned box workflow, not all customer history. Region reports use aggregates and avoid exposing individual behavior unless a support case and explicit permission require access.

Marketing consent is scoped by sender, channel and purpose. Changing a business owner does not silently expand the purpose or recipients of existing customer consent. A merchant receiving a customer's delivery phone number does not receive newsletter permission.

## 9. Permission acceptance checks

Implementation must prove at least these cases:

- Business A cannot read, change, refund or receive socket updates for Business B's order.
- A branch-limited cashier cannot select another branch to sell stock.
- A customer cannot call the manual-payment confirmation endpoint.
- A regional admin cannot manage another region by editing a URL.
- A merchant cannot claim to be verified by changing its profile request body.
- A manager cannot invite an employee with more powerful permissions than its own delegation permits.
- A revoked employee's existing session cannot perform another protected write.
- Administrative repair leaves an audit record and does not bypass money invariants.
- Neither an account registration nor a review creates marketing consent.

API scope details are defined in [the API specification](12-API-SPECIFICATION.md); database relationships and uniqueness constraints are in [database design](11-DATABASE-DESIGN.md).
