# DEMO.md: the demo story's numbers

Every number here comes from the real code running on the demo seed (`lib/demo/seed.ts`), and
`lib/forecast/demo-story.test.ts` and `lib/forecast/month.test.ts` check each one. If the seed changes, those tests say
exactly which number moved. Everything in the demo shop is **simulated**: no real shop, customers or payments.

**Today in the demo:** Thu 3 Dec 2026 (`DEMO_TODAY=2026-12-03`), India time.

## 1. The shop

**Chashni Sweets**, a mithai shop in Jaipur. Walk-in customers at the counter pay by UPI QR or cash; regulars order
by phone and WhatsApp and pay by UPI; wedding caterers order in bulk on credit. December is wedding season.

| Who | Role |
|---|---|
| Lakshmi | The owner. Minds the money. |
| Mohan | Head halwai. Minds the kitchen, asks for things (a new kadhai, two helpers). |
| Raju | Counter staff. |

Keeps at least **₹50,000** in the account. A day within ₹25,000 above that is **tight**.

## 2. The seed

- **8 products:** kaju katli (₹650), motichoor ladoo (₹560), gulab jamun (₹420), rasgulla (₹380), malai ghewar
  (₹480), bhujia (₹360), festive gift box (₹1,200), and wedding mithai by the kg (₹1,200, story only).
- **90 days of history**, ending yesterday: one counter-sales line a day (about ₹15,000 on weekdays, ₹24,000 at
  weekends, ±10%) and 649 phone and WhatsApp orders paid by UPI (6 a weekday, 10 a weekend day, give or take one).
  UPI to a shop carries no fee, so what arrives is the full amount.
- **Money out:**

| Payee | Amount | When | Notes |
|---|---|---|---|
| Doodhwala Dairy (milk, khoya) | about ₹60,000 | every 10 days: 10, 20, 30 Dec | Not confirmed: found from history |
| Shop rent | ₹35,000 | the 10th | |
| Staff pay (6 people) | ₹90,000 | the 7th | |
| Ghee Shakkar Traders (ghee, sugar) | ₹42,000 | the 18th, on 30-day credit | Up from ₹39,000 |
| Jwala Gas Agency (cylinders) | ₹9,000 | every Saturday | |
| Electricity | ₹9,000 | the 5th | Auto-debit |
| Bhatti loan EMI | ₹6,500 | the 15th | Auto-debit |
| GST payment | ₹14,000 | the 20th | |
| UPI soundbox rental | ₹499 | the 13th | Auto-debit nobody wrote down: found from history |

- **Lakshmi's transfers to her savings:** seven, irregular, ₹1.4 to ₹2.5 lakh each. No payee, so they are never
  projected.
- **Money owed to the shop:**
  - **Shubh Vivah Caterers**, a wedding caterer: 40 kg of wedding mithai, **₹48,000**, delivered Mon 23 Nov, due
    Tue 1 Dec, not paid. They allowed contact, so tmrw may remind them. A second, smaller order: 10 gift boxes for an
    engagement (sagai), **₹12,000**, due Mon 14 Dec, so "woh shaadi wala order" needs SIE's reranker to find the
    wedding one.
  - **Twelve households on the khata** (the credit book): ₹5,350 in all, settling on Thu 31 Dec.
  - **Kavita Joshi**: an unpaid ₹420 gulab jamun order. She never allowed contact, so the Guard blocks a reminder.
- **Risky orders**, for the risk check: Rohit Malhotra, a brand-new buyer, 20 gift boxes (₹24,000) at 11:58 pm,
  pending; Aman Gill, new, 3 failed payments; Rakesh Gupta, a regular, suddenly 15 boxes of kaju katli (₹9,750),
  pending.
- **The team's requests**, in their own words (Hinglish): three about the kadhai ("Badi kadhai ka handle toot gaya"),
  one from the dairy asking for ₹60,000 by Thursday, one from Mohan asking for two helpers from Saturday.
- **Want to do:** a second bhatti for wedding orders (₹1,20,000, ₹32,000 already put aside, wanted Sat 19 Dec), a
  stall at the Jaipur winter food fair (₹30,000), Makar Sankranti til-ladoo gift boxes (₹45,000).
- **Focus line:** "Second bhatti before the wedding rush peaks".
- **Balance at the start of today:** ₹67,968.47. The opening balance 90 days ago (₹7,25,629.47) is worked back from
  it. No past day ends below ₹0.

## 3. Regular payments found from the history

- "We think Doodhwala Dairy is paid about ₹60,000 every 10 days, next on Thu 10 Dec."
- "We think UPI soundbox is paid ₹499 on the 13th of each month, next on Sun 13 Dec."
- Confirmed: electricity, gas, staff pay, rent, the bhatti EMI, ghee and sugar, GST.

## 4. Expected sales

The average for each weekday over the last 8 weeks, counter sales and orders together:

| Sun | Mon | Tue | Wed | Thu | Fri | Sat |
|---|---|---|---|---|---|---|
| ₹30,002.88 | ₹19,804.38 | ₹19,280.13 | ₹19,178.88 | ₹19,467.25 | ₹18,880.38 | ₹31,950.38 |

Confidence: high ("A usual week lands within about 1% of the average").

## 5. Story step 1: ₹7,000 short on Thu 10 Dec

| Day | Out | Closes | State |
|---|---|---|---|
| Thu 3 Dec (today) | | ₹87,435.72 | Covered (₹33,750 held for a risk check) |
| Sat 5 Dec | Electricity ₹9,000, gas ₹9,000 | ₹1,20,266.48 | Covered |
| Mon 7 Dec | Staff pay ₹90,000 | ₹80,073.74 | Covered |
| **Thu 10 Dec** | **Rent ₹35,000, milk ₹60,000** | **₹43,000.00** | **Short by ₹7,000** |
| Fri 11 Dec | | ₹61,880.38 | Tight |

**Headline:** "Clear until Wednesday. On Thu 10 Dec you'll be ₹7,000 short: the milk bill and rent land the same day."

**Ready on Thu 10 Dec:** ₹88,000 of ₹95,000 (rent fully, ₹53,000 of the milk bill).

## 6. Story step 3: Shubh Vivah Caterers pay ₹48,000

Paid by UPI, in full. Thu 10 Dec closes at ₹91,000, and every day for the next 30 is covered: "Clear for the next 30
days. Thu 10 Dec is covered too, when rent and the milk bill go out."

## 7. Fix the gap: the other ways

- **Move the milk bill:** "Move Doodhwala Dairy's ₹60,000 payment to Sat 12 Dec". Covered. Simulated.
- **A short-term loan:** "Take a ₹7,000 short-term loan": paid in today, ₹7,140.00 back on Sat 12 Dec (2% fee).
  Ends Thu 10 Dec at exactly the ₹50,000 minimum, so tight. Simulated: no real loan is made.

## 8. "Can I afford a ₹20,000 order on Monday?"

- **Before any fix:** no. It makes Thu 10 Dec ₹27,000 short.
- **After Shubh Vivah pays:** yes. Monday closes at ₹1,08,073.74.

## 9. The month page (December)

- **Verdict:** "The month adds up. The 10th doesn't."
- **Must pay:** ₹4,12,999 (14 payments, three of them the milk bill).
- **Coming in:** about ₹7.57 lakh, counting what customers owe. **Left for plans:** about ₹3.44 lakh.
- **Today panel:** ₹0 safe to spend ("The 10th is ₹7,000 short."); ₹88,000 of ₹95,000 ready on the 10th; Shubh
  Vivah owes ₹48,000; the bhatti fund ₹32,000 of ₹1,20,000, "Not on track for the 19th yet".
- **After Shubh Vivah pays:** every day covered, ₹41,000 safe to spend, the bhatti "On track for the 19th".
