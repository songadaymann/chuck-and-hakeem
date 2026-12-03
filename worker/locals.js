import { DurableObject } from 'cloudflare:workers';

// Locals (numbered crews, later). Shipped empty in R0 so the class and its migration exist before any code uses it;
// nothing reaches it yet.
export class Locals extends DurableObject {}
