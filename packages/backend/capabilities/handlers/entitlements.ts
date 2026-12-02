import { consumeFileCredit, readFileEntitlement } from '../../domain/entitlements';
import type { HomiioToolContext, HomiioToolHandlers } from './context';

/** The account (and operator) the ticket names, for the ledger read; own lane only. */
const ledgerActingFor = ({ fileRequester }: HomiioToolContext) =>
  fileRequester?.kind === 'own' ? fileRequester.actingFor : undefined;

export const ENTITLEMENT_HANDLERS: HomiioToolHandlers = {
  readFileEntitlement: async (_input, context) => ({
    ...(await readFileEntitlement(context.accountId, ledgerActingFor(context))),
  }),
  consumeFileCredit: async (_input, context) => ({
    ...(await consumeFileCredit(context.accountId, ledgerActingFor(context))),
  }),
};
