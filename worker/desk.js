import { DurableObject } from 'cloudflare:workers';

// The Desk (scout drafts and the owner's desk, later). Shipped empty in R0 so the class and its migration exist
// before any code uses it; nothing reaches it yet.
export class Desk extends DurableObject {}
