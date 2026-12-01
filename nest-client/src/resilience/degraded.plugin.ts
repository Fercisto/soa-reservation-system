import { ApolloServerPlugin } from '@apollo/server';

import { degradedContext } from './degraded.context.js';

/**
 * Adds extensions.degraded to the GraphQL response when a service answered in degraded
 * mode (saved data, or not available), so the frontend can tell the user.
 */
export const degradedPlugin: ApolloServerPlugin = {
  async requestDidStart() {
    return {
      async willSendResponse({ response }) {
        const notices = degradedContext.getStore()?.notices;

        if (notices?.length && response.body.kind === 'single') {
          response.body.singleResult.extensions = {
            ...response.body.singleResult.extensions,
            degraded: notices,
          };
        }
      },
    };
  },
};
