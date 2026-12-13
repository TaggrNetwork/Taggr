# Ethereum Migration

TAGGR moves to an ERC20 on Ethereum L1. Phase 1 is the token and a one-way IC → L1 bridge (no L1 → IC path). Phase 2 locks L1 tokens into a stake contract that counts as Taggr voting power and can hand token control to L1. Later phases grow governance.

# Phase 1 — Token and bridge

## Decisions

| Topic                 | Decision                                                                               |
| --------------------- | -------------------------------------------------------------------------------------- |
| L1                    | Ethereum mainnet only (chain id 1)                                                     |
| Digest scheme         | EIP-712                                                                                |
| Recipe deadline       | None — replay protection is the mint index bitmask, controller nominations use a nonce |
| Role-change signing   | Deferred to the governance phase; no user-reachable signing in phase 1                 |
| Decimals / max supply | 18 decimals, `MAX_SUPPLY = 1e24` wei (1,000,000 TAGGR)                                 |
| Bridge economics      | No protocol fee; signing cycles charged at cost in credits; minimum 1 TAGGR            |
| Controller change     | Two-step nominate/accept                                                               |
| Frontend              | In-app `/ethereum` page with an injected EIP-1193 wallet; no relayer or WalletConnect  |

## Canister EOA

Implemented: secp256k1, key `CONFIG.ecdsa_key_name` (`dfx_test_key` dev, `key_1` mainnet), derivation path `b"ethereum"` (`src/backend/env/ethereum.rs`), address cached in state and exposed via `eth_address`.

Signing endpoint (implemented):

-   `sign_with_ecdsa` through `canisters::call_canister_with_payment` (upgrade guard), attaching `ic_cdk::api::cost_sign_with_ecdsa`.
-   Signs only canister-constructed digests. No `sign(hash)` endpoint; that would be a signing oracle for the EOA.
-   Low-s (EIP-2), 65-byte `r || s || v`; `v` by recovering both ids against the cached address (`k256/ecdsa`).
-   Authenticated trigger; cycles cost charged in credits.

## Token contract

Immutable ERC20 on OpenZeppelin; no proxy, pause or fees; `burn(amount)` is self-only and reduces `totalSupply`, so explorer supply accounting stays on-chain. 18 decimals, `MAX_SUPPLY = 1e24` wei. `mint` is minter-only; `controller` sets the minter and transfers control two-step (`nominateController` / `acceptController`). `mintWithAuthorization(to, amount, index, sig)` and `nominateControllerWithAuthorization(candidate, nonce, sig)` are permissionless (anyone may relay) and verify EIP-712 signatures against the current role holder; the latter is reserved for a later handover.

Replay protection for mints is a bitmask over the canister-assigned, monotonically increasing recipe `index`; each signature is stored with its recipe, and a failed signing consumes only the index. One slot covers 256 mints. Controller nominations do not use indices: they carry `nominationNonce`, the controller generation, which moves on every nomination and on every `acceptController`, so a nomination signature is single use and never shares state with mint recipes. Events: `MinterChanged`, `ControllerNominated`, `ControllerChanged`.

## Digest

EIP-712 domain: name `TAGGR`, version `1`, chainId `1`, `verifyingContract` = token. Mint struct: `Mint(address to, uint256 amount, uint256 index)`. Nomination struct: `NominateController(address candidate, uint256 nonce)`. No deadline: the index and the nomination nonce prevent reuse, the recipient and candidate are fixed, and a minter or controller rotation invalidates pending signatures (drain recipes before rotating). 1 IC base unit = `1e16` wei.

## Bridge

`EthMintRecipe { index, user_id, eth_address, amount, burn_block, signature }` in stable state, never `#[serde(skip)]`; every field has a `serde` default so recipes and the bridge state stay readable when fields are added. `bridge_out(amount, eth_address)` is authenticated: validate the address and the minimum (1 TAGGR), refuse the caller while an emergency-proposal vote is registered or while the caller has an open proposal (which locks tokens), then check the balance, charge the signing fee, burn (fee 0) and book `bridged_out`, reserve the index, build the digest, await `sign_with_ecdsa`, then store the recipe in a mutation that can no longer fail. The burn precedes the signature on purpose: every replica serving `sign_with_ecdsa` sees the response, so a signature produced for a burn that then failed (the caller can move, escrow or freeze the tokens while the call is in flight) would let a single subnet node — not a threshold of them — mint on L1 without a matching burn, breaking the supply accounting silently. A rejected signing call refunds the burn (the `bridged_out` entry is dropped before the refund mints, so the cap check sees the supply as it stood before the bridge) but keeps the fee and the index, since the call may have burned the cycles. A response that cannot be decoded or normalised keeps the burn and logs a critical error: it may carry a valid signature every replica has seen, so a refund could let a single node mint on L1 for tokens that are back on the IC. The fee is exactly the cycle cost of one signature and is booked as revenue via `State::charge`: canister top ups already deduct the signing cycles from revenue, so leaving the fee off the books would make token holders pay for every signature. `eth_recipes` returns the caller's recipes, `bridge_recipe(index)` is a public query. The caller must be a registered user, calling from its own principal: cold wallet principals are refused, because `link_cold_wallet` is a one-sided claim — any unregistered principal can link itself to a user that has no cold wallet yet — and resolving the caller through it would let a stranger burn at the linked user's expense and charge that user the signing fee. Lifting this requires a consented link (`docs` risk list below); balances on subaccounts are not bridgeable. The burn inherits existing escrow and emergency-vote locks (`token.rs:440`, `:496`).

Supply: `ic_total_supply + bridged_out + new_mint <= maximum_supply`, computed once by `State::total_supply` / `remaining_supply`, with `bridged_out` cumulative and persisted. Enforced at weekly mining, founder vesting, auction close and Funding/Rewards execution; `TokenStats::circulating_supply` stays IC-only and `bridged_out` is exposed next to it.

## Deployment, testing, risks

-   Mainnet; the token constructor sets `minter` and `controller` to the canister EOA; phase 2 hands the controller to the stake contract via the reserved signed nomination, which must be signed against the current `nominationNonce()` and relayed promptly, since any nomination moves the nonce and makes it stale. Verified source; cycles budgeted; desktop-only injected-wallet UI on `/ethereum`.
-   Foundry: mint paths, index reuse, wrong signer, cap, two-step controller, signed nomination (single use, stale after a direct nomination and after a handover), events. Rust: digest vector, signature normalisation and recovery, address parsing and fee conversion, bridge pre-checks (user, refused cold wallet, key readiness, balance, locks) and the supply cap (`total_supply`, `mint_tokens`, Funding validation). E2E: **not implemented yet**. Nothing exercises a canister signature against a deployed `TaggrToken`, so the two suites above cover the wire format only from their own side. Also unverified: the local replica's `cost_sign_with_ecdsa("dfx_test_key")` cost — if it reports zero cycles, the `fee == 0` guard in `bridge_out` refuses every dev bridge. The `dev` build points at Anvil (`chain id 31337`, token `0x5FbDB2315678afecb367f032d93F642f64180aa3`).
-   Risks: trusted peg until governance (canister can mint to the cap); the contract cannot verify IC burns, the signature is the sole proof; canister key loss breaks the peg; a backup/restore index regression makes one recipe unmintable (fails safe, no double mint); immutable, bugs are fixed by migration; a signing that fails after the burn has committed but before the recipe is stored (a trap, or a response that cannot be decoded or normalised; a rejected call is refunded) leaves the tokens burned with no recipe, recoverable only by governance; `link_cold_wallet` takes no approval from the linked user, so any unregistered principal can claim a user that has no cold wallet — it inflates that user's `total_balance`/VP with the claimant's tokens, distorts `token_stats` attribution and is re-linkable after an `unlink_cold_wallet`, so linking needs a consented two-step flow (user nominates, cold principal accepts, like `request_principal_change` / `change_principal`) before cold-wallet bridging can come back.

# Phase 2 — Stake contract and L1 voting power

Goal: L1-locked TAGGR counts as Taggr voting power, and once (and if) the Taggr DAO deems it safer than keeping the stake on IC, token control moves to L1 stakers.

## Decisions

| Topic              | Decision                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Scope              | Staking and controller handover; no params, no topics, no general proposals                                                  |
| Token controller   | `TaggrStake`, via phase 1's reserved signed nomination after a passed Taggr proposal                                         |
| Token minter       | Canister EOA, unchanged                                                                                                      |
| Nominations        | Concurrent; any active staker may open one; each staker backs at most one; the first to pass hands over and voids the rest   |
| Approval threshold | 66% of active stake (not unlocking, not inactive) at handover, and nonzero backing                                           |
| Inactive stake     | Marked inactive after 270 days (~9 months) without staker action, permissionlessly; leaves the denominator until reactivated |
| Handover delay     | 30 days minimum from nomination to handover                                                                                  |
| Approval weight    | Live: stake added after a nomination opened counts                                                                           |
| Withdrawal delay   | Chosen per staker on first stake, 7–90 days; increase-only while staked; unlock covers the whole balance                     |
| Cancel unlock      | `cancelUnlock()` until withdrawal                                                                                            |
| Taggr VP           | Only active stake (not unlocking, not inactive) counts as Taggr (IC) voting power, read via `stakeOf`                        |
| Parameter changes  | None; constants in immutable code, changed only by migrating to a new controller                                             |
| L1 reads           | Daily `eth_call`s via the EVM RPC canister, 3 of 4 providers must agree                                                      |

## Stake contract

`TaggrStake` is immutable; the token address is its only constructor argument and all parameters are constants. Nothing is signed, so it has no EIP-712 domain. It does two things: it holds L1 stake that counts as Taggr voting power, and, once it is the token controller, it lets stakers elect the next controller.

| Constant                    | Value    | Meaning                                             |
| --------------------------- | -------- | --------------------------------------------------- |
| `MIN_WITHDRAWAL_DELAY`      | 7 days   | Shortest delay from `startUnlock()` to `withdraw()` |
| `MAX_WITHDRAWAL_DELAY`      | 90 days  | Longest delay a staker may choose                   |
| `INACTIVITY_PERIOD`         | 270 days | Inactivity after which stake can be marked inactive |
| `HANDOVER_DELAY`            | 30 days  | Minimum nomination age before handover              |
| `HANDOVER_APPROVAL_PERCENT` | 66       | Share of active stake a nomination needs            |

### Staking

Motivation: stake is the basis of both Taggr voting power and handover weight, so it must stay locked while it counts and leave only after a known delay.

-   `stake(amount, withdrawalDelay)` pulls tokens with `transferFrom`; reverts while unlocking or once released; reactivates inactive stake. The first stake sets the staker's withdrawal delay (7–90 days); later stakes must pass a delay at least as long and raise it if longer. The delay never decreases while staked, because the canister's sync-failure fallback relies on it. Every stake clears the staker's backing and restarts its stake age (`activeSince`).
-   `startUnlock()` starts the withdrawal delay for the whole balance; from then on the stake is no longer active. `cancelUnlock()` reverts that any time before withdrawal.
-   `withdraw()` returns the tokens once the delay has passed. It never depends on the controller role. Once released (see below), it returns them at once from any state, without `startUnlock()`.

Each staker is in exactly one state:

| From      | Call                    | To        | Notes                                         |
| --------- | ----------------------- | --------- | --------------------------------------------- |
| none      | `stake`                 | Active    | Sets the withdrawal delay                     |
| Active    | `stake`                 | Active    | May raise the delay; adds to live backing     |
| Active    | `startUnlock`           | Unlocking | Clears the backing                            |
| Active    | `markInactive` (anyone) | Inactive  | After `INACTIVITY_PERIOD`; clears the backing |
| Inactive  | `stake` / `heartbeat`   | Active    | Backing is not restored                       |
| Inactive  | `startUnlock`           | Unlocking |                                               |
| Unlocking | `cancelUnlock`          | Active    | Counts as activity                            |
| Unlocking | `withdraw`              | none      | After the withdrawal delay                    |

Any other call reverts: `stake`, `heartbeat`, `back`, `proposeController` and `markInactive` on unlocking stake, `startUnlock` twice, `cancelUnlock` or `withdraw` when not unlocking.

### Activity

Motivation: lost keys would otherwise count forever; dead stake above 34% of active stake would make the handover threshold unreachable (Taggr likewise counts only active users' voting power).

-   `heartbeat()` refreshes the caller's activity and reactivates inactive stake. `stake`, `proposeController`, `back`, `unback` and `cancelUnlock` refresh it too.
-   `markInactive(staker)` is permissionless once the staker has been inactive for `INACTIVITY_PERIOD`: the stake stops being active (as on unlock) and loses its backing, but stays withdrawable through the normal unlock.

### Controller handover

Motivation: once the Taggr DAO hands the token controller to `TaggrStake`, stakers alone decide its next holder; nominations are concurrent so a junk nomination cannot block a real one.

-   `acceptTokenController()` is permissionless and makes the contract call `token.acceptController()`; it completes the phase 1 → 2 handover, sets `wasController` and bumps `epoch`, voiding every nomination opened before the contract held the role, so each nomination ages its full `HANDOVER_DELAY` in public under `TaggrStake` control.
-   `released()` is `wasController && token.controller() != address(this)`: true once a nominee has accepted the role from the contract. A handover that is only pending does not release, since `TaggrStake` is still controller and a nearly empty contract could then pass any nomination. Once released, `withdraw()` needs no delay, `stake()` reverts and `stakeOf` reports zero, so stakers can move to the successor at once.
-   `proposeController(nominee)` opens a new nomination (nonzero nominee) and returns its id; the caller must have active stake; it does not back it. Any number can be open.
-   `back(id)` puts the caller's active stake behind a live nomination, moving it from the caller's previous one; it reverts on a dead nomination, on the one already backed, and while the caller's stake has been active for less than `HANDOVER_DELAY` (`StakeTooYoung`). Stake age starts at the last `stake()`, `cancelUnlock()` or reactivation. Motivation: weight that decides a handover must have been locked for 30 days, so borrowed, flash-loaned or freshly bought tokens cannot pass a nomination in one transaction (the new controller could otherwise mint the loan back at once). `unback()` withdraws support without unlocking; it reverts without a live backing.
-   `handOverController(id)` is permissionless: it checks that the nomination is live, that `HANDOVER_DELAY` has passed since it was opened, that `weight > 0` (so a nomination never passes on empty stake, e.g. after everyone unlocked) and that `weight * 100 >= HANDOVER_APPROVAL_PERCENT * totalActive`, bumps the epoch (voiding this and every other open nomination) and calls `token.nominateController(nominee)`. It does not move stake or touch the minter. The handover delay is a minimum public period, not a reaction window after approval: a nomination is visible for at least 30 days, but once that has passed it can gather 66% and be handed over in the same block. The safeguards are the 66% of active stake measured at handover and the 30-day stake age that every backer needs. Fresh stake counts in `totalActive` at once, so new stake can block a handover before it can back one; blocking still needs tokens locked for at least the withdrawal delay, like any veto of more than 34%.

### Views and events

-   Views: `stakeOf(address) → (activeAmount, withdrawalDelay)`, `stakeOf(address[]) → (uint256[] activeAmounts, uint256[] withdrawalDelays)`, `totalLocked()`, `totalActive()`, `withdrawalDelayOf(address)`, `unlockStartedAt(address)`, `lastActiveAt(address)`, `activeSince(address)`, `backingOf(address)`, `nominations(id)`, `isLive(id)`, `wasController()`, `released()`. `activeAmount` is zero while unlocking, inactive or released; the Taggr sync reads it.
-   Events: `Staked`, `UnlockStarted`, `UnlockCancelled`, `Withdrawn`, `MarkedInactive`, `Reactivated`, `ControllerProposed`, `Backed`, `Unbacked`, `ControllerHandedOver`.

### Accounting

All operations are O(1). `totalLocked` is all stake not yet withdrawn; `totalActive` excludes unlocking and inactive stake and is the threshold denominator. Each staker records the nomination it backs; a nomination is live while it exists and its epoch equals the contract's epoch, and a backing that points to a dead nomination is ignored. `back()` adds the staker's stake to the nomination's weight and later `stake()` clears the backing; `unback()`, `startUnlock()` and `markInactive()` remove it; `cancelUnlock()` and reactivation return the stake to `totalActive`. The threshold is measured at handover, so staking without backing dilutes a nomination.

## Taggr integration

-   `link_eth_address(address, sig)` verifies an EIP-712 signature binding canister/domain, principal and address (k256 recovery); one address maps to one user; linking another address replaces it. The typed data is fixed: domain `TAGGR` / `1` / `eth_chain_id` / the token address, struct `LinkEthAddress(string principal,address ethAddress)`, where `principal` is the caller's principal text. Only that principal can submit the signature, so no nonce is needed. The signature arrives hex-encoded, so the update argument stays a plain string for the hand-rolled frontend ABI. `eth_stake_info` exposes the linked address, the synced stake and the last sync.
-   A daily timer reads L1 through the EVM RPC canister with the providers it picks for Ethereum mainnet; a result counts only if 3 of 4 providers agree, the same setup as the ckETH minter. It reads `stakeOf(linked_addresses)` in chunks of 200 addresses, each `eth_call` at the `finalized` block. The sync is applied only if every call returns a consistent result. All or nothing keeps one `last_sync_timestamp` valid for every user, so a failed chunk's stale stake cannot have its countdown refreshed by the others; a skipped sync is logged as a warning. The sync runs as part of the daily chores, so their pending flag keeps two runs from overlapping. Its calls go through the canister's shared call helper, so they count as open calls and a pending upgrade waits for them. It persists `last_sync_timestamp` (the canister's time of the sync) and per-user `l1_locked` and withdrawal delay.
-   Later release: `total_balance = balance + cold_balance + l1_locked`; it counts wherever cold balance does.
-   Rollout: the first release syncs `l1_locked` and displays it, but does not add it to `total_balance` or to emergency release votes. Counting follows in a later release, once the synced values have been checked against L1.
-   Sync failure (Taggr cannot read L1): stake seen active at the last successful sync cannot leave the contract before `last_l1_sync + withdrawal delay`, where `last_l1_sync` is the canister's time of the last successful sync. The finalized block lags it by about 15 minutes, so expiry is that much late at most. The canister keeps that `l1_locked` until then and counts it as zero afterwards: `expire_l1_stake` runs after every failed daily sync, so the countdown needs no L1 access and takes effect at most a day late. Unlocks started after the last sync are invisible, so while syncs fail such stake keeps its VP until the delay expires. This fallback holds only while `TaggrStake` is not released: once the token controller has moved on from it, all of its stake can leave at once, so the canister counts L1 stake as zero at the first sync after the release, where `stakeOf` reports zero for everyone. Until that sync, released stake keeps its VP.
-   Later release: an emergency release vote saves the voter's `balance + l1_locked` at vote time, as it saves the IC balance today. Unlike IC tokens, L1 stake cannot be frozen after the vote, so the saved L1 part keeps counting if the voter unstakes afterwards.
-   Frontend: the `/ethereum` page keeps the bridge and adds an L1 staking section: link the connected wallet, the synced stake, the wallet's active stake and unlock time read through the wallet, and three actions: `stake` (which first asks for a token approval when the allowance is too low), `startUnlock` and `withdraw`. Profiles show `l1_locked`. There is no UI for `cancelUnlock`, `heartbeat`, `markInactive`, `proposeController` or `back`.
-   Local development: the `dev` build skips the sync. `eth_stake_address` points at the mainnet contract, so staking transactions revert on Anvil.

## Handover from IC governance to L1 (only if most stake migrates)

The canister signs `NominateController(TaggrStake, nominationNonce())` and it is relayed promptly through `nominateControllerWithAuthorization`; anyone calls `acceptTokenController()`. The canister is assumed alive until then.

After that, the elected address of a passed nomination becomes the token controller (root role), not the minter; the token's two-step accept applies, after which it can `setMinter` and nominate successors. `TaggrStake` loses its path automatically once it is no longer controller: `handOverController` reverts at the token with `NotController` and changes nothing. A nominee that never accepts is harmless: `TaggrStake` stays controller and a later handover overwrites the pending nomination.

## Migration to a new governance contract

Rules and parameters change only by handing the controller to a new contract `GovV2`:

1. Deploy `GovV2(token, …)`; it must be able to call `token.acceptController()` itself (a permissionless `acceptTokenController()`), since the token accepts only from the nominee. A multisig or EOA works the same way.
2. `TaggrStake.proposeController(GovV2)`; stakers `back` it; after 30 days and with 66% of active stake, anyone calls `handOverController(id)`.
3. Anyone calls `GovV2.acceptTokenController()`.
4. Once step 3 completes, `TaggrStake` is released: stakers `withdraw()` at once, with no withdrawal delay, and stake in `GovV2`.
5. If the canister is still alive, the daily sync switches to `GovV2.stakeOf` (canister upgrade).

`GovV2` starts with almost no stake, so any nomination opened in it right after the handover needs only a tiny stake; its own handover delay must comfortably exceed the stakers' withdrawal delays (up to 90 days) so honest stakers can move over and dilute.
