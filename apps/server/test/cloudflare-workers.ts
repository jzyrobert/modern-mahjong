/** Stand-in for the runtime's `cloudflare:workers` module in Node test runs. */
export class DurableObject {
  constructor(
    protected ctx: unknown,
    protected env: unknown,
  ) {}
}
