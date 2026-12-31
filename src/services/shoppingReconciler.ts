import type { ShoppingListItem, TrackedShip } from '../types';
import { namesMatch } from './diffEngine';

export interface ReconcileResult {
  updatedList: ShoppingListItem[];
  newlyInstalled: ShoppingListItem[];
}

/**
 * Checks a newly saved/re-insured ship loadout against active shopping list plans.
 * Any planned or purchased upgrade for this ship that now appears in the ship's
 * insured loadout is automatically marked as "installed"!
 */
export function reconcileShoppingListForShip(
  ship: TrackedShip,
  shoppingList: ShoppingListItem[],
): ReconcileResult {
  const now = new Date().toISOString();
  const newlyInstalled: ShoppingListItem[] = [];

  const updatedList = shoppingList.map((plan) => {
    if (plan.status === 'installed' || plan.kind === 'material') return plan;

    // Match by exact ship ID (or same ship name if user saved as new/re-imported)
    const sameShip =
      plan.shipId === ship.id ||
      plan.shipName.toLowerCase().trim() === ship.name.toLowerCase().trim();
    if (!sameShip) return plan;

    // Count how many units of the target upgrade are now present in this ship's loadout
    const installedQty = ship.items
      .filter((it) => it.category === plan.category && namesMatch(it.name, plan.targetName))
      .reduce((sum, it) => sum + it.quantity, 0);

    if (installedQty >= plan.quantity) {
      const completed: ShoppingListItem = {
        ...plan,
        shipId: ship.id,
        shipName: ship.name,
        shipNickname: ship.nickname,
        status: 'installed',
        installedAt: now,
      };
      newlyInstalled.push(completed);
      return completed;
    }

    return plan;
  });

  return { updatedList, newlyInstalled };
}
