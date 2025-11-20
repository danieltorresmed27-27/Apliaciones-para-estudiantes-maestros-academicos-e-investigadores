
export interface PageContent {
  pageNumber: number;
  text: string;
}

export interface AnalyzedTopic {
  id: string;
  title: string;
  description: string;
}

export interface TopicContent {
  originalQuotes: { text: string; page: number }[];
  generatedText: string;
}

export enum AppStep {
  PROJECT_START = 0,
  UPLOAD = 1,
  IDENTIFY = 2,
  INDEX = 4, // Step 3 is the loading transition
  TOPIC_SOURCES = 5,
  TOPIC_GENERATION = 6,
  TOPIC_AUDIO = 7,
  TOPIC_IMAGES = 8,
  TOPIC_INTEGRATION = 9,
  TOPIC_FORMAT_CHECK = 10,
  TOPIC_HUMANIZE = 11
}

export type VoiceGender = 'Male' | 'Female';

export interface SearchResult {
  title: string;
  uri: string;
  thumbnail?: string;
}

export interface VerificationResult {
  status: 'VALID' | 'INVALID_PAGE' | 'FAKE';
  originalQuote: string;
  originalPage: number;
  correctedPage?: number; // If found on another page
  reason?: string;
}

export interface CitationCheckResult {
  citationText: string;
  claimedPage: number;
  status: 'VALID' | 'INVALID';
  correctionSuggestion?: string;
}

export interface ProjectData {
  version: number;
  lastModified: number;
  projectName: string;
  step: AppStep;
  fileName?: string;
  pdfPages: PageContent[];
  topics: AnalyzedTopic[];
  selectedTopic?: AnalyzedTopic;
  currentQuotes: { text: string; page: number }[];
  currentGeneratedText: string;
  generatedHistory: string[];
  audioUrl?: string;
  imageSearchResults?: { text: string; sources: SearchResult[] };
  selectedImageIndices?: number[]; // Indices of selected images from search results
}
