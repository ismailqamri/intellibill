import { getAuthToken } from "./auth";
import type { Expense } from "./expenses";

type ExpenseInput = Pick<Expense, "title" | "category" | "amount" | "paymentMethod" | "withdrawnBy" | "notes"> & {
  requestId: string;
};

async function expenseRequest<T>(options: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  if (!token) throw new Error("Sign in to access expenses.");
  const api = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";
  const response = await fetch(`${api}/expenses`, {
    ...options,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || "Expense request failed.");
  return body;
}

export async function fetchExpenses(signal?: AbortSignal) {
  const data = await expenseRequest<{ expenses: Expense[] }>({ signal });
  return data.expenses;
}

export async function saveExpense(input: ExpenseInput) {
  const data = await expenseRequest<{ expense: Expense }>({ method: "POST", body: JSON.stringify(input) });
  return data.expense;
}
