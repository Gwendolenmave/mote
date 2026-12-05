/**
 * Public Mote actor identity.
 *
 * Mote distinguishes the owner from any number of AI agents and from
 * system-owned operations. Provider/model identity is data, not a fixed role.
 */
export type MoteActor =
  | { readonly kind: "owner" }
  | { readonly kind: "agent"; readonly id: string }
  | { readonly kind: "system" };

export function moteActorKey(actor: MoteActor): string {
  switch (actor.kind) {
    case "owner":
      return "owner";
    case "system":
      return "system";
    case "agent":
      if (!/^[a-z0-9][a-z0-9._:-]{0,127}$/u.test(actor.id)) {
        throw new Error("mote_actor_invalid");
      }
      return `agent:${actor.id}`;
  }
}
