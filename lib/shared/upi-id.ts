/**
 * The shop's own (simulated) UPI ID, from its name: "Chashni Sweets" -> "chashni.sweets@sim". One rule for the UPI
 * gateway (lib/upi), which makes payment links to it, and the inbox (lib/inbox), which checks a payment screenshot
 * was paid to it. "@sim" means it can never be a real person's account.
 */
export function shopUpiIdFor(shopName: string): string {
  const handle = shopName.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "") || "shop";
  return `${handle}@sim`;
}
