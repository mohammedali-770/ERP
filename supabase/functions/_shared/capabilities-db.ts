/**
 * What the capabilities function asks the database: 0172's three routes (ADR-0130 §6).
 *
 * As every module's: the actor is the FIRST argument and its own, never inside an input object,
 * and the only caller is ./capabilities.ts, which passes `session.personId` there and nothing
 * else (ADR-0025). The decision time is not a parameter: the driver passes now().
 */

/** erp.list_capabilities(): every capability with its states, and the open facilities. */
export interface CapabilitiesAnswer {
  readonly capabilities: readonly Readonly<Record<string, unknown>>[];
  readonly facilities: readonly Readonly<Record<string, unknown>>[];
}

/** One decision at one scope: a facility, or the organisation when facilityId is null, stated so. */
export interface SetCapabilityStateInput {
  readonly decisionId: string;
  readonly capabilityKey: string;
  readonly facilityId: string | null;
  readonly state: string;
  /** The decision the form read at that scope; null where the scope never had one. */
  readonly expectedDecisionId: string | null;
  readonly reason: string;
}

export interface CapabilitiesDb {
  listCapabilities(actor: string): Promise<CapabilitiesAnswer>;
  capabilityHistory(actor: string, capabilityKey: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  setCapabilityState(actor: string, input: SetCapabilityStateInput): Promise<void>;
}
