// Types for shared/warfront.js (used by the phone app's TypeScript). Hand-written: keep in step with the JS.
export type Side = 'red' | 'blue'
export interface Unit { id: number; side: Side; type: string; d: string; t: number; hp: number; progress?: number }
export interface DcState { owner: 0 | 1 | 2; fw: number; fwMax: number; ids: number; blackout: number }
export interface MapDc { name: string; t: number; home: Side | null; capital?: boolean; built?: number }
export interface WarfrontMap { kind: 'warfront'; W: number; H: number; seed: number; terrain: string; dcs: MapDc[]; wall: { q0: number; q1: number }; hexKm: number; regionNames: string[] }
export interface SideState { credits: number; missiles: number; disrupted: number; recon: number; kills: number; losses: number }
export interface MatchEvent { k: string; side?: Side; t?: number; from?: number; dc?: number; ok?: boolean }
export interface GameState {
  seed: number; turn: number; wall?: boolean; owner: number[]; units: Unit[]; dcs: DcState[]; sides: Record<Side, SideState>
  winner: Side | 'draw' | null; reason: string | null; anomaly?: boolean; events: MatchEvent[]; log: string[]
  built: Record<Side, Record<string, number>>; brk?: { level: number } | null
}
export interface Warfront { map: WarfrontMap; st: GameState; seed: number; buildTurns: number }
export interface WarPlan { name: string; mix: Record<string, number>; dcs: number; factories: number; dcPlace: string; facPlace: string; posture: string; origin: string }
export interface Site { place: 'dc' | 'factory'; t: number }
export interface HumanControl { plan: WarPlan; sites?: Site[]; rally?: number | null; depth?: number }
export type Orders = { moves: { id: number; to?: number; strike?: number }[]; cyber: unknown[]; strikes: unknown[]; builds: unknown[]; research?: unknown[] }
export interface DesignStats { role: string; cost: number; hp: number; ground?: boolean; air?: boolean; naval?: boolean; orbital?: boolean; cyber?: boolean; factory?: boolean; kmPerDay: number }

export const BUILD_MS: number
export const TURN_DELAY_MS: number
export const MIN_SIZE: number
export const MAX_SIZE: number
export const PRESETS: string[]
export function buildTurnsFor(buildMs?: number, turnMs?: number): number
export function newWarfront(opts: { seed?: number; size?: number; W?: number; H?: number; buildTurns?: number; buildMs?: number; turnMs?: number }): Warfront
export function presetPlan(name: string | null | undefined, m: Warfront, side: Side): WarPlan
export function aiOrders(m: Warfront, side: Side, cfg?: { plan?: WarPlan | null; depth?: number; width?: number; doctrine?: string }): Orders
export function humanOrders(m: Warfront, side: Side, h: HumanControl): Orders
export function canQueueSite(m: Warfront, side: Side, place: Site['place'], t: number, queued?: Site[]): { ok: boolean; reason?: string }
export function pruneSites(m: Warfront, side: Side, sites: Site[]): Site[]
export function openWall(m: Warfront): void
export function step(m: Warfront, orders: Record<Side, Orders>): GameState
export function checkInvariants(m: Warfront): string[]
export function stateHash(m: Warfront): string
export function alive(st: GameState, side: Side): boolean
export const PROTOCOL_VERSION: 1
export const ORDER_DELAY: number
export const HASH_EVERY: number
export function canonicalBuild(b: { plan: string; sites: Site[] }): string
export function commitBuild(b: { plan: string; sites: Site[] }, salt: string): string
export function validateMessage(m: unknown): string[]
export function verifyReveal(msg: { build: { plan: string; sites: Site[] }; salt: string }, commitHash: string): boolean
export const R: {
  SIDES: Side[]; SIDE_ID: Record<Side, 1 | 2>; OTHER: Record<Side, Side>
  WF: { dcCost: number; maxDcs: number; dcSpacing: number; factoryCost: number; maxFactories: number; unitCap: number; startCredits: number }
  halfOf(map: WarfrontMap, t: number): Side | null
  spec(st: GameState, u: Unit): DesignStats
}
export const AI: { STRATEGIES: Record<string, Omit<WarPlan, 'name' | 'origin'>> }
