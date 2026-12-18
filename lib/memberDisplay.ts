export type DisplayMember = {
  grade: "예비신사" | "신사" | "구사";
  position?: string;
  team?: string;
};

export const memberDisplayLabel = (member: DisplayMember) => member.grade;
