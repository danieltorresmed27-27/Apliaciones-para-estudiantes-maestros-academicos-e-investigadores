import { PageContent } from '../types';

// We access the global pdfjsLib loaded via CDN in index.html
declare const pdfjsLib: any;

export const extractTextFromPDF = async (file: File): Promise<PageContent[]> => {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  
  const pages: PageContent[] = [];
  
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();
    const textItems = textContent.items.map((item: any) => item.str).join(' ');
    
    // Basic cleanup of whitespace
    const cleanedText = textItems.replace(/\s+/g, ' ').trim();
    
    if (cleanedText.length > 0) {
      pages.push({
        pageNumber: i,
        text: cleanedText
      });
    }
  }
  
  return pages;
};