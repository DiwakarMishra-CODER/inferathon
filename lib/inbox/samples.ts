/**
 * Sample messages for the demo shop, one per kind the agent handles. Written by the team for Chashni Sweets' story
 * (DEMO.md); the voice note was made with the Mac's Hindi voice ("Lekha"), not recorded by a person.
 */
export interface InboxSample {
  id: string;
  label: string;
  sender: string;
  text?: string;
  /** A file in public/samples/. */
  audioFile?: string;
}

export const INBOX_SAMPLES: InboxSample[] = [
  { id: "dairy-text", label: "Dairy: bill went up (Hinglish)", sender: "Doodhwala Dairy", text: "Lakshmi ji doodh ka bill 62k ho gaya hai, guruvar tak bhej dena 🙏" },
  { id: "dairy-voice", label: "Dairy: voice note (Hindi)", sender: "Doodhwala Dairy", audioFile: "dairy-voice-note.wav" },
  { id: "shubh-promise", label: "Shubh Vivah: pays tomorrow", sender: "Shubh Vivah Caterers", text: "Namaste ji, 48000 ka payment kal pakka kar denge. Shaadi ke kaam me thoda late ho gaya." },
  { id: "unknown-utr", label: "\"Paid\", with a UTR", sender: "Shubh Vivah Caterers", text: "Paid Rs 48,000 by UPI, UTR 612345678901. Please confirm." },
  { id: "mohan-kadhai", label: "Mohan: new kadhai", sender: "Mohan", text: "Didi badi kadhai ka handle toot gaya, nayi kadhai lagegi, 8-9 hazaar ki aayegi." },
  { id: "ghee-hindi", label: "Ghee bill (Hindi)", sender: "Ghee Shakkar Traders", text: "लक्ष्मी जी, घी और शक्कर का बिल ₹42,000 है, 18 तारीख तक भेज दीजिए।" },
];
