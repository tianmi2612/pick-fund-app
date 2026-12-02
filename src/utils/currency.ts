const vndNumberFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0,
});

export function formatVND(amount: number, withSuffix = true): string {
  const rounded = Math.round(amount);
  const formatted = vndNumberFormatter.format(rounded);
  return withSuffix ? `${formatted}đ` : formatted;
}

export function formatSignedVND(amount: number, type: 'INFLOW' | 'OUTFLOW'): string {
  const abs = Math.abs(Math.round(amount));
  const formatted = vndNumberFormatter.format(abs);
  return type === 'INFLOW' ? `+${formatted}đ` : `−${formatted}đ`;
}

export function parseVNDInput(raw: string): number {
  const cleaned = raw.replace(/[^\d]/g, '');
  if (!cleaned) return 0;
  const num = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(num) ? num : 0;
}

export function assertPositiveIntVND(amount: number, label = 'Số tiền'): number {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error(`${label} phải là số nguyên VNĐ lớn hơn 0.`);
  }
  return amount;
}

export function assertNonNegativeIntVND(amount: number, label = 'Số tiền'): number {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error(`${label} phải là số nguyên VNĐ lớn hơn hoặc bằng 0.`);
  }
  return amount;
}
