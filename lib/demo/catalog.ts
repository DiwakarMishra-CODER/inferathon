import type { Cents } from "@/types";

/** Chashni Sweets' menu: what customers order by phone and WhatsApp and pay for by UPI. Prices and costs in paise.
 *  SIMULATED. */
export interface CatalogItem {
  key: string;
  sku: string;
  name: string;
  description: string;
  priceCents: Cents;
  costCents: Cents;
  /** Relative chance the item appears in a simulated order. 0 = only ordered in the story. */
  weight: number;
}

export const DEMO_CATALOG: readonly CatalogItem[] = [
  { key: "kaju", sku: "CS-KAJU", name: "Kaju katli, 500 g", description: "Cashew fudge with silver leaf, made every morning.", priceCents: 65_000, costCents: 38_000, weight: 18 },
  { key: "ladoo", sku: "CS-LADO", name: "Motichoor ladoo, 1 kg", description: "Fried in desi ghee, about 30 pieces.", priceCents: 56_000, costCents: 26_000, weight: 16 },
  { key: "jamun", sku: "CS-JAMN", name: "Gulab jamun tin, 1 kg", description: "Soft jamuns in rose syrup.", priceCents: 42_000, costCents: 18_000, weight: 14 },
  { key: "rasgulla", sku: "CS-RASG", name: "Rasgulla tin, 1 kg", description: "Spongy chhena balls in light syrup.", priceCents: 38_000, costCents: 16_000, weight: 10 },
  { key: "ghewar", sku: "CS-GHEW", name: "Malai ghewar, 4 pieces", description: "Jaipur's honeycomb sweet, topped with rabri.", priceCents: 48_000, costCents: 22_000, weight: 10 },
  { key: "namkeen", sku: "CS-NAMK", name: "Bikaneri bhujia, 1 kg", description: "Spicy gram-flour sev, fresh fried.", priceCents: 36_000, costCents: 17_000, weight: 12 },
  { key: "giftbox", sku: "CS-GIFT", name: "Festive gift box, 1 kg", description: "Assorted mithai in a printed box. Order a day ahead.", priceCents: 1_20_000, costCents: 62_000, weight: 6 },
  { key: "wedding", sku: "CS-WEDD", name: "Wedding mithai, per kg", description: "Assorted mithai for weddings, made to order, 20 kg or more.", priceCents: 1_20_000, costCents: 64_000, weight: 0 },
];

export const DEMO_CUSTOMER_NAMES: readonly string[] = [
  "Shubh Vivah Caterers", "Anjali Verma", "Rakesh Gupta", "Pooja Sharma", "Imran Qureshi", "Neha Agarwal",
  "Suresh Meena", "Kavita Joshi", "Vikram Singh Rathore", "Fatima Sheikh", "Arjun Khandelwal", "Ritu Saini",
  "Manoj Kumawat", "Deepa Nair", "Harpreet Kaur", "Sanjay Jain", "Meera Iyer", "Abdul Rahman",
  "Sunita Choudhary", "Karan Mehta", "Priyanka Bansal", "Rahul Yadav", "Shabnam Bano", "Gaurav Mathur",
  "Lata Goyal", "Nitin Soni", "Ayesha Khan", "Prakash Bairwa", "Swati Pareek", "Joseph D'Souza",
  "Rekha Kanwar", "Amit Saxena", "Divya Purohit", "Mohit Agrawal", "Sarla Devi", "Yusuf Ali",
  "Tanvi Bhatia", "Hemant Sharma", "Geeta Rawat", "Sharma Tent House",
];
