import { Star } from "lucide-react";
import type { Section } from "../../sections";
export default {
  id: "favorite",
  title: "즐겨찾기",
  icon: Star,
  matches: (file) => file.favorite,
  badge: (file) => (file.favorite ? "★ " : ""),
} satisfies Section;
