export type ParceladoCalculation = {
  amount: number;
  installments: number;
  percentage: number;
  interestAmount: number;
  totalAmount: number;
  perInstallment: number;
};

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateParceladoFromAdminPlan(input: {
  amount: number;
  installments: number;
  percentage: number;
}): ParceladoCalculation {
  const amount = Number(input.amount);
  const installments = Math.trunc(Number(input.installments));
  const percentage = Number(input.percentage);

  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Valor do empréstimo inválido");
  if (!Number.isInteger(installments) || installments < 1) throw new Error("Quantidade de parcelas inválida");
  if (!Number.isFinite(percentage) || percentage < 0) throw new Error("Percentual do ADM inválido");

  const interestAmount = roundMoney(amount * (percentage / 100));
  const totalAmount = roundMoney(amount + interestAmount);
  const perInstallment = roundMoney(totalAmount / installments);

  return { amount, installments, percentage, interestAmount, totalAmount, perInstallment };
}

export function buildAdminParceladoContract(input: { amount: number; installments: number; percentage: number; releaseDate: string }) {
  const { amount, installments, percentage, releaseDate } = input;
  if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount - roundMoney(amount)) > 1e-8) throw new Error("Valor inválido.");
  if (!Number.isInteger(installments) || installments < 1 || installments > 120) throw new Error("Quantidade de parcelas inválida.");
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 9999) throw new Error("Percentual inválido.");
  const date = new Date(releaseDate + "T12:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== releaseDate) throw new Error("Data de liberação inválida.");
  const calc = calculateParceladoFromAdminPlan({ amount, installments, percentage });
  const schedule = Array.from({ length: installments }, (_, index) => {
    date.setUTCDate(date.getUTCDate() + 30);
    return { installmentNumber: index + 1, dueDate: date.toISOString().slice(0, 10), amount: index === installments - 1 ? roundMoney(calc.totalAmount - calc.perInstallment * (installments - 1)) : calc.perInstallment };
  });
  if (!Number.isSafeInteger(Math.round(calc.totalAmount * 100)) || schedule.some(row => row.amount <= 0)) throw new Error("Valor insuficiente ou inválido para a quantidade de parcelas.");
  return { ...calc, days: installments * 30, dueDate: schedule[schedule.length - 1].dueDate, schedule };
}
