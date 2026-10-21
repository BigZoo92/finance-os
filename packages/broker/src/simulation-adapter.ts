import {
  DEFAULT_AUTOMATION_LIMITS,
  simulateFill,
  type AutomationLimits,
} from '@finance-os/finance-engine/automation'
import { clientOrderIdFor, indicativeQuantity } from './intent'
import {
  brokerError,
  type BrokerAdapter,
  type BrokerFill,
  type BrokerOrder,
  type BrokerPosition,
  type SubmitOutcome,
} from './types'

/**
 * The enabled execution path: a deterministic in-process simulator built on
 * `simulateFill` (finance-engine). It fills at the reference price plus
 * slippage when the limit allows, and nothing ever leaves the process.
 */
export const createSimulationAdapter = (
  options: { limits?: AutomationLimits; now?: () => Date; accountId?: string } = {}
): BrokerAdapter<'simulation'> => {
  const limits = options.limits ?? DEFAULT_AUTOMATION_LIMITS
  const now = options.now ?? (() => new Date())
  const accountId = options.accountId ?? 'simulation'
  const orders = new Map<string, BrokerOrder>()
  const fills: BrokerFill[] = []
  let sequence = 0

  const submit = async (intent: Parameters<BrokerAdapter['submit']>[0]): Promise<SubmitOutcome> => {
    const clientOrderId = clientOrderIdFor(intent)
    if ((intent.environment as string) !== 'simulation') {
      return {
        kind: 'not_sent',
        clientOrderId,
        error: brokerError(
          'rejected',
          'not_simulation',
          'the simulator only takes simulation intents'
        ),
      }
    }
    const duplicate = [...orders.values()].find(order => order.clientOrderId === clientOrderId)
    if (duplicate) {
      return {
        kind: 'rejected',
        clientOrderId,
        error: brokerError(
          'rejected',
          'duplicate_client_order_id',
          'this order was already simulated'
        ),
      }
    }
    sequence += 1
    const brokerOrderId = String(sequence)
    const quantity = indicativeQuantity(intent)
    const fill = simulateFill({
      intent: {
        side: intent.side,
        instrumentId: intent.instrument.conid ?? intent.instrument.isin ?? '',
        venueId: intent.venueId,
        quantity,
        limitPrice: intent.limitPrice,
        notionalEur: intent.notionalEur,
      },
      referencePriceEur: intent.collar.referencePrice,
      limits,
    })
    const order: BrokerOrder = {
      brokerOrderId,
      clientOrderId,
      accountId,
      conid: intent.instrument.conid,
      side: intent.side,
      totalQuantity: quantity,
      filledQuantity: fill.filled ? fill.quantity : 0,
      averagePrice: fill.filled ? fill.price : null,
      state: fill.filled ? 'filled' : 'rejected',
      rawStatus: fill.filled ? 'Filled' : 'Inactive',
    }
    orders.set(brokerOrderId, order)
    if (!fill.filled) {
      return {
        kind: 'rejected',
        clientOrderId,
        error: brokerError('rejected', 'limit_not_reached', fill.reason),
      }
    }
    fills.push({
      executionId: `sim-${brokerOrderId}`,
      brokerOrderId,
      clientOrderId,
      accountId,
      conid: intent.instrument.conid,
      side: intent.side,
      quantity: fill.quantity,
      price: fill.price,
      executedAt: now().toISOString(),
    })
    return { kind: 'accepted', brokerOrderId, clientOrderId, state: 'filled' }
  }

  const positions = (): BrokerPosition[] => {
    const byConid = new Map<string, number>()
    for (const fill of fills) {
      if (fill.conid === null) continue
      const sign = fill.side === 'SELL' ? -1 : 1
      byConid.set(fill.conid, (byConid.get(fill.conid) ?? 0) + sign * fill.quantity)
    }
    return [...byConid].map(([conid, quantity]) => ({
      accountId,
      conid,
      quantity,
      averageCost: null,
      currency: null,
    }))
  }

  return {
    environment: 'simulation',
    status: async () => ({
      ok: true,
      value: { authenticated: true, connected: true, competing: false },
    }),
    accounts: async () => ({
      ok: true,
      value: { accounts: [accountId], selectedAccount: accountId },
    }),
    preflight: async () => ({ ok: true, value: { accountId } }),
    submit,
    cancel: async brokerOrderId => {
      const order = orders.get(brokerOrderId)
      if (!order) {
        return {
          ok: false,
          error: brokerError('rejected', 'unknown_order', 'no such simulated order'),
        }
      }
      if (order.state === 'working') orders.set(brokerOrderId, { ...order, state: 'cancelled' })
      return { ok: true, value: { brokerOrderId } }
    },
    orderStatus: async brokerOrderId => {
      const order = orders.get(brokerOrderId)
      return order
        ? { ok: true, value: order }
        : { ok: false, error: brokerError('rejected', 'unknown_order', 'no such simulated order') }
    },
    orders: async () => ({ ok: true, value: { orders: [...orders.values()], complete: true } }),
    fills: async () => ({ ok: true, value: [...fills] }),
    positions: async () => ({ ok: true, value: positions() }),
    cash: async () => ({ ok: true, value: [] }),
  }
}
