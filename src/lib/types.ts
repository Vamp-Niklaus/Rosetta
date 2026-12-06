export type Difficulty = "Easy" | "Medium" | "Hard";
export type Status = "unsolved" | "progress" | "done";
export type Revision = "Unrevised" | "Rev 1" | "Rev 2" | "Mastered";

export interface Problem {
  id?: string | number;
  category: string;
  subtopic: string;
  title: string;
  platform?: string;
  practiceUrl?: string;
  practiceLinks?: { platform: string; url: string }[];
  articleUrl: string;
  youtubeUrl: string;
  difficulty: Difficulty;
  status: Status;
  starred: 0 | 1;
  note: string;
  revision: Revision;
  order: number;
  algos?: string[];
  deleted?: boolean;
}

export interface JournalEntry {
  date: string;
  content: string;
  problemsSolved: number;
  mood: number;
  hours: number;
  updatedAt: number;
}
