/** On pi.events, because each extension has its own copy of a module. The data is Contact[]. */
export const CONTACTS_EVENT = "peers:contacts";

/** A session that belongs to this one: the subagents extension names its members. */
export interface Contact {
  address: string;
  label: string;
}
