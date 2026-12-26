import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { MealbookApplication, type MealbookRepository } from '../../meal-domain/src/index';
import { createMealbookServer, localDate } from './server';

/** One signed-in household: where its book is kept and which clock it lives by. */
export interface MealbookSession {
  repository: MealbookRepository;
  /** IANA name, such as Europe/Paris. */
  timeZone: string;
}
export interface MealbookHandlerOptions {
  /** Checks the request's credentials. `null` refuses it. There is no way to switch this off. */
  authorize: (request: Request) => Promise<MealbookSession | null>;
}

/**
 * An MCP endpoint that uses only web-standard Request and Response, so it runs unchanged in a
 * Cloudflare Worker (`export default { fetch: createMealbookHandler(...) }`) or in Node. Each
 * request stands alone; the repository rejects a write that raced another one.
 */
export function createMealbookHandler(options: MealbookHandlerOptions) {
  return async (request: Request): Promise<Response> => {
    const session = await options.authorize(request);
    if (!session)
      return new Response(JSON.stringify({ error: 'Sign in to Mealbook first.' }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer' },
      });
    const server = createMealbookServer({
      application: new MealbookApplication(session.repository),
      today: () => localDate(session.timeZone),
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return transport.handleRequest(request);
  };
}
