'use strict';
/**
 * FINLIFE — Debt Simplification Service
 *
 * Minimizes the number of transactions needed to settle group debts.
 * Uses the "net balance" algorithm:
 *  1. Compute net balance for each member (positive = owed money, negative = owes money)
 *  2. Greedily match largest creditor with largest debtor
 *  3. Result: minimum number of payments to settle all debts
 */

/**
 * @param {Array} members  — [{ user_id, name }]
 * @param {Array} expenses — [{ paid_by_user_id, splits: [{ user_id, amount }] }]
 * @returns {Array} settlements — [{ from_user_id, from_name, to_user_id, to_name, amount }]
 */
const simplifyDebts = (members, expenses) => {
  // Step 1: Compute net balance per member
  const balances = {};
  for (const m of members) {
    balances[m.user_id] = { user_id: m.user_id, name: m.name, balance: 0 };
  }

  for (const expense of expenses) {
    const payer = expense.paid_by_user_id;
    for (const split of expense.splits) {
      if (split.user_id === payer) continue; // payer doesn't owe themselves
      // Payer is owed this amount
      if (balances[payer]) balances[payer].balance += parseFloat(split.amount);
      // Splitter owes this amount
      if (balances[split.user_id]) balances[split.user_id].balance -= parseFloat(split.amount);
    }
  }

  // Step 2: Separate creditors (balance > 0) and debtors (balance < 0)
  const creditors = Object.values(balances).filter(b => b.balance > 0.01).sort((a, b) => b.balance - a.balance);
  const debtors   = Object.values(balances).filter(b => b.balance < -0.01).sort((a, b) => a.balance - b.balance);

  const settlements = [];
  let ci = 0, di = 0;

  while (ci < creditors.length && di < debtors.length) {
    const credit = creditors[ci];
    const debt   = debtors[di];
    const amount = Math.min(credit.balance, Math.abs(debt.balance));

    if (amount > 0.01) {
      settlements.push({
        from_user_id: debt.user_id,
        from_name:    debt.name,
        to_user_id:   credit.user_id,
        to_name:      credit.name,
        amount:       parseFloat(amount.toFixed(2)),
      });
    }

    credit.balance -= amount;
    debt.balance   += amount;

    if (credit.balance < 0.01) ci++;
    if (Math.abs(debt.balance) < 0.01) di++;
  }

  return settlements;
};

module.exports = { simplifyDebts };
