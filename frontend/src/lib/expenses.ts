export const expensePaymentMethods = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "bank", label: "Bank" },
  { value: "card", label: "Card" },
] as const;

export const expenseCategories = [
  "Delivery", "Fuel", "Salary", "Rent", "Electricity", "Internet",
  "Personal Withdrawal", "Purchase Expense", "Maintenance", "Other",
];

export type Expense = {
  _id: string;
  title: string;
  category: string;
  paymentMethod: (typeof expensePaymentMethods)[number]["value"];
  amount: number;
  withdrawnBy?: string;
  notes?: string;
  createdAt: string;
};

export type ExpenseFilters = { search: string; from: string; to: string; category: string; method: string };

const businessDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
});

export function expenseDay(timestamp: string | Date) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = Object.fromEntries(businessDate.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function filterExpenses(expenses: Expense[], { search, from, to, category, method }: ExpenseFilters) {
  const query = search.trim().toLowerCase();
  return expenses.filter(expense => {
    const day = expenseDay(expense.createdAt);
    return expense.title.toLowerCase().includes(query)
      && (!category || expense.category === category)
      && (!method || expense.paymentMethod === method)
      && (!from || day >= from)
      && (!to || (day && day <= to));
  });
}

export function summarizeExpenses(expenses: Expense[], now = new Date()) {
  const month = expenseDay(now).slice(0, 7);
  let total = 0, thisMonth = 0, cash = 0, bankUpi = 0;
  for (const expense of expenses) {
    const paise = Math.round(expense.amount * 100);
    total += paise;
    if (expenseDay(expense.createdAt).slice(0, 7) === month) thisMonth += paise;
    if (expense.paymentMethod === "cash") cash += paise;
    if (expense.paymentMethod === "bank" || expense.paymentMethod === "upi") bankUpi += paise;
  }
  return { total: total / 100, thisMonth: thisMonth / 100, cash: cash / 100, bankUpi: bankUpi / 100 };
}
