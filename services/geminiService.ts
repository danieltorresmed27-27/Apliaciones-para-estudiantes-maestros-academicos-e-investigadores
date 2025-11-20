
import { GoogleGenAI, Type, Modality } from "@google/genai";
import { AnalyzedTopic, PageContent, TopicContent, VoiceGender, SearchResult, VerificationResult, CitationCheckResult } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

const MODEL_TEXT = 'gemini-2.5-flash';
const MODEL_TTS = 'gemini-2.5-flash-preview-tts';

// Access global LAMEJS
declare const lamejs: any;

// --- Helper to format prompt with context ---
const formatContext = (pages: PageContent[]): string => {
  return pages.map(p => `[Página ${p.pageNumber}]: ${p.text}`).join('\n\n');
};

// --- Helper: Decode Base64 to Uint8Array ---
const decodeBase64 = (base64: string): Uint8Array => {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
};

// --- 1. Analyze PDF Structure (Step 3 & 4) ---
export const analyzePdfStructure = async (pages: PageContent[]): Promise<AnalyzedTopic[]> => {
  const context = formatContext(pages);

  const response = await ai.models.generateContent({
    model: MODEL_TEXT,
    contents: `Eres un analista experto de documentos para la app "Creando con Daniel Medina".
    
    Tarea: Analiza el contenido completo del siguiente libro y detecta los TEMAS PRINCIPALES.
    Instrucciones:
    1. Ignora el índice literal del libro.
    2. Identifica temas conceptuales profundos y lógicos.
    3. Asegúrate de que los temas sean distintos entre sí para evitar superposición de contenidos.
    
    TEXTO DEL LIBRO:
    ${context}
    `,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            title: { type: Type.STRING, description: "Nombre único del tema" },
            description: { type: Type.STRING, description: "Descripción breve" }
          },
          required: ["id", "title", "description"]
        }
      }
    }
  });

  if (response.text) {
    return JSON.parse(response.text) as AnalyzedTopic[];
  }
  throw new Error("No se pudo analizar el PDF.");
};

// --- 2. Extract Quotes (Step 5) ---
export const extractTopicQuotes = async (topicTitle: string, pages: PageContent[], previouslyUsedQuotes: string[] = []): Promise<{ text: string; page: number }[]> => {
  const context = formatContext(pages);

  const response = await ai.models.generateContent({
    model: MODEL_TEXT,
    contents: `Eres un investigador exhaustivo.
    TEMA SELECCIONADO: "${topicTitle}".
    
    Tarea: Extrae TODAS las citas textuales, fragmentos o párrafos del libro que hablen específicamente de este tema.
    
    Reglas Estrictas:
    1. Indica el número de página exacto.
    2. NO repitas citas que se encuentren en temas anteriores (aunque en este caso, prioriza la relevancia para ESTE tema).
    3. Sé exhaustivo.
    
    TEXTO DEL LIBRO:
    ${context}`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            text: { type: Type.STRING, description: "Cita textual" },
            page: { type: Type.NUMBER, description: "Número de página" }
          },
          required: ["text", "page"]
        }
      }
    }
  });

  if (response.text) {
    return JSON.parse(response.text);
  }
  throw new Error("Error extrayendo fuentes.");
};

// --- 2.1 Verify Sources (Step 5 Validation) ---
export const verifySourceQuotes = async (quotes: { text: string; page: number }[], pages: PageContent[]): Promise<VerificationResult[]> => {
  // To avoid token limits, we might need to be clever, but for now we send the full context if possible or check individually.
  // Sending full context is safer for logical verification.
  const context = formatContext(pages);
  const quotesJson = JSON.stringify(quotes);

  const response = await ai.models.generateContent({
    model: MODEL_TEXT,
    contents: `Tarea: Verificar la autenticidad de las siguientes citas extraídas de un libro.
    
    LIBRO COMPLETO:
    ${context}
    
    CITAS A VERIFICAR:
    ${quotesJson}
    
    Instrucciones:
    Para cada cita, verifica:
    1. ¿Existe el texto en el libro? (Puede ser un fragmento aproximado).
    2. ¿Está en la página indicada?
    
    Devuelve un JSON con el resultado para CADA cita.
    Estados posibles: 
    - VALID: Correcto.
    - INVALID_PAGE: El texto existe pero en otra página (indica la correcta).
    - FAKE: El texto no existe en el libro (alucinación).`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            originalQuote: { type: Type.STRING },
            originalPage: { type: Type.NUMBER },
            status: { type: Type.STRING, enum: ["VALID", "INVALID_PAGE", "FAKE"] },
            correctedPage: { type: Type.NUMBER, description: "Solo si el estado es INVALID_PAGE" },
            reason: { type: Type.STRING }
          },
          required: ["originalQuote", "originalPage", "status"]
        }
      }
    }
  });

  if (response.text) {
    return JSON.parse(response.text) as VerificationResult[];
  }
  throw new Error("Error verificando fuentes.");
};


// --- 3. Generate Creative Text (Step 6) ---
export const generateCreativeText = async (topicTitle: string, quotes: { text: string; page: number }[], previousTexts: string[], targetWordCount: number): Promise<string> => {
  const quotesContext = quotes.map(q => `"${q.text}" (Pág. ${q.page})`).join('\n---\n');
  
  const previousContext = previousTexts.length > 0 
    ? `EVITAR REPETIR IDEAS O ESTRUCTURAS DE LOS SIGUIENTES TEXTOS YA GENERADOS: \n${previousTexts.map(t => t.substring(0, 200) + "...").join('\n')}`
    : "No hay textos previos generados.";

  const response = await ai.models.generateContent({
    model: MODEL_TEXT,
    contents: `Eres un escritor y editor experto, reconocido por tu capacidad para sintetizar información compleja en narrativas claras, lógicas y coherentes. Trabajas para Daniel Medina.
    
    TEMA A DESARROLLAR: "${topicTitle}"
    
    FUENTES DISPONIBLES (Citas del libro original con número de página):
    ${quotesContext}
    
    CONTEXTO A EVITAR (Repeticiones):
    ${previousContext}
    
    OBJETIVO PRINCIPAL:
    Escribir un texto nuevo de aproximadamente **${targetWordCount} PALABRAS** que destaque por su **LÓGICA, COHERENCIA y CLARIDAD**.
    
    INSTRUCCIONES DE REDACCIÓN (CRÍTICO):
    
    1. **SELECCIÓN DE LAS MEJORES FUENTES**: 
       - Analiza las fuentes proporcionadas arriba. No las uses todas indiscriminadamente.
       - Selecciona y prioriza aquellas que aporten mayor solidez argumentativa y claridad al tema.
       - Integra estas fuentes de manera fluida para construir un argumento robusto.
    
    2. **LÓGICA Y COHERENCIA**:
       - El texto debe tener una estructura lógica impecable: Introducción clara al tema, desarrollo ordenado de ideas (de lo general a lo particular o cronológicamente), y una conclusión sólida.
       - Las transiciones entre párrafos deben ser suaves y naturales. Evita saltos abruptos de información.
    
    3. **PERSPECTIVA DEL AUTOR (3ª PERSONA)**:
       - El sujeto gramatical de la narración es SIEMPRE el AUTOR(A) del libro fuente.
       - Tú no opinas. Tú relatas lo que el autor piensa, expone o analiza.
       - Ejemplos permitidos: "El autor sostiene que...", "Ella profundiza en la idea de...", "Según el escritor...".
       - Identifica el género del autor por el contexto. Si no es claro, usa "el autor" o "la autora" consistentemente.
    
    4. **USO OBLIGATORIO DE CITAS**:
       - Debes respaldar las afirmaciones integrando citas textuales de las fuentes.
       - FORMATO ÚNICO DE CITA: Solo el número de página entre paréntesis al final de la idea o cita. Ejemplo: "...como se evidencia en el análisis" (Pág. 12).
       - PROHIBIDO usar etiquetas como "Fuente 1", "Referencia", etc. NO pongas "Fuente:".
    
    5. **ESTILO Y CLARIDAD**:
       - Usa un lenguaje natural, humano y académico pero accesible.
       - Evita la ambigüedad. Sé preciso.
       - El texto debe ser totalmente indetectable como IA: Varía la longitud de las oraciones y el vocabulario.
    
    6. **FORMATO LIMPIO (PROHIBICIONES ESTRICTAS)**:
       - NO uses guiones (-), viñetas o listas.
       - NO uses asteriscos (*).
       - NO uses signos numeral (#).
       - NO pongas subtítulos ni títulos intermedios.
       - El resultado debe ser PROSA CONTINUA dividida únicamente por párrafos.
    
    Genera ahora el texto cumpliendo estrictamente con la extensión de ${targetWordCount} palabras, priorizando la coherencia y la claridad:`,
    config: {
      maxOutputTokens: 8192,
      temperature: 0.7, 
    }
  });

  if (response.text) {
    return response.text;
  }
  throw new Error("Error generando el texto creativo.");
};

// --- 3.1 Verify Generated Citations (Step 6 Validation) ---
export const verifyGeneratedContentCitations = async (generatedText: string, pages: PageContent[]): Promise<CitationCheckResult[]> => {
  const context = formatContext(pages);
  
  // We ask the model to extract citations from the text and verify them against the PDF content.
  const response = await ai.models.generateContent({
    model: MODEL_TEXT,
    contents: `Eres un auditor de calidad de textos.
    
    TEXTO GENERADO:
    ${generatedText}
    
    TEXTO FUENTE ORIGINAL (PDF):
    ${context}
    
    TAREA:
    1. Identifica todas las afirmaciones seguidas de una cita de página, ej: "(Pág. 12)".
    2. Verifica si la afirmación anterior a la cita REALMENTE se encuentra o se sustenta en esa página del texto fuente.
    
    Devuelve un JSON lista de verificaciones.
    Estados: VALID (Correcto), INVALID (No se dice eso en esa página o página no existe).
    Si es INVALID, sugiere una corrección (ej. quitar cita o cambiar página si la encuentras).`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            citationText: { type: Type.STRING, description: "La frase o afirmación citada" },
            claimedPage: { type: Type.NUMBER },
            status: { type: Type.STRING, enum: ["VALID", "INVALID"] },
            correctionSuggestion: { type: Type.STRING }
          },
          required: ["citationText", "claimedPage", "status"]
        }
      }
    }
  });

  if (response.text) {
    return JSON.parse(response.text) as CitationCheckResult[];
  }
  return [];
};

// --- 3.2 Correct Generated Text based on Report ---
export const correctGeneratedTextCitations = async (currentText: string, report: CitationCheckResult[]): Promise<string> => {
  // Filter only invalid ones
  const errors = report.filter(r => r.status === 'INVALID');
  if (errors.length === 0) return currentText;

  const response = await ai.models.generateContent({
    model: MODEL_TEXT,
    contents: `Corrige el siguiente texto basándote en el reporte de errores de citación.
    
    TEXTO ACTUAL:
    ${currentText}
    
    ERRORES A CORREGIR:
    ${JSON.stringify(errors)}
    
    INSTRUCCIONES:
    - Si la sugerencia es cambiar la página, cámbiala.
    - Si la cita es falsa, elimina la referencia a la página o reescribe la frase para que no requiera cita, o elimínala si es falsa.
    - Mantén el resto del texto intacto.`,
    config: {
      maxOutputTokens: 8192,
    }
  });

  return response.text || currentText;
};


// --- 4. Generate Audio (Step 7) ---
export const generateAudio = async (text: string, gender: VoiceGender): Promise<ArrayBuffer> => {
  const voiceName = gender === 'Male' ? 'Fenrir' : 'Kore';

  // Chunking Strategy.
  const chunks = text.match(/[^.!?]+[.!?]+[\s\n]*/g) || [text];
  const groupedChunks: string[] = [];
  let currentGroup = "";
  
  for (const sentence of chunks) {
    if ((currentGroup + sentence).length < 1500) {
      currentGroup += sentence;
    } else {
      groupedChunks.push(currentGroup);
      currentGroup = sentence;
    }
  }
  if (currentGroup) groupedChunks.push(currentGroup);

  // Initialize MP3 Encoder
  // Channels: 1, SampleRate: 24000, Kbps: 128
  const mp3Encoder = new lamejs.Mp3Encoder(1, 24000, 128);
  const mp3Parts: Uint8Array[] = [];
  let totalEncoded = 0;

  for (const chunk of groupedChunks) {
    if (!chunk.trim()) continue;

    const response = await ai.models.generateContent({
      model: MODEL_TTS,
      contents: {
        parts: [{ text: chunk }]
      },
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: voiceName
            }
          }
        }
      }
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    
    if (base64Audio) {
      const pcmData = decodeBase64(base64Audio);
      const samples = new Int16Array(pcmData.buffer);
      
      const mp3Buf = mp3Encoder.encodeBuffer(samples);
      if (mp3Buf.length > 0) {
        mp3Parts.push(mp3Buf);
        totalEncoded += mp3Buf.length;
      }
    }
  }
  
  const mp3End = mp3Encoder.flush();
  if (mp3End.length > 0) {
    mp3Parts.push(mp3End);
    totalEncoded += mp3End.length;
  }

  if (totalEncoded === 0) {
    throw new Error("No se pudo generar el audio.");
  }

  const fullMp3 = new Uint8Array(totalEncoded);
  let offset = 0;
  for (const part of mp3Parts) {
    fullMp3.set(part, offset);
    offset += part.length;
  }

  return fullMp3.buffer;
};

// --- 5. Search Images (Step 8) ---
export const searchTopicImages = async (topicTitle: string, contextText: string): Promise<{ text: string, sources: SearchResult[] }> => {
  const response = await ai.models.generateContent({
    model: MODEL_TEXT,
    contents: `Busca imágenes, diagramas o referencias visuales en la web que sean relevantes para ilustrar el siguiente tema generado: "${topicTitle}".
    
    Usa la herramienta de búsqueda (Google Search) para encontrar páginas que contengan estas imágenes.
    
    En tu respuesta de texto:
    1. Describe brevemente 5 imágenes o recursos visuales que encontraste.
    2. Para cada una, menciona de qué trata, fecha aproximada de publicación (si está disponible) y el lugar/sitio de publicación.
    3. NO inventes URLs, usa las proporcionadas por la herramienta de grounding.
    
    Texto de contexto: ${contextText.substring(0, 500)}...`,
    config: {
      tools: [{ googleSearch: {} }],
    }
  });

  const text = response.text || "No se encontró información textual.";
  
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const sources: SearchResult[] = [];

  chunks.forEach((chunk: any) => {
    if (chunk.web?.uri && chunk.web?.title) {
      const thumbnail = chunk.web?.thumbnailImage?.url || chunk.web?.thumbnailUri;
      
      sources.push({
        title: chunk.web.title,
        uri: chunk.web.uri,
        thumbnail: thumbnail
      });
    }
  });

  return { text, sources };
};

// --- 6. Integrate Images into Text (Step 9 - Deprecated logic kept if needed, but mainly unused now) ---
export const integrateImagesIntoText = async (currentText: string, selectedImages: SearchResult[]): Promise<string> => {
    // Logic deprecated based on user request, but keeping function stub to avoid import errors if called
    return currentText;
};

// --- Step 10: Check and Clean Formatting ---
export const checkAndCleanFormatting = async (text: string): Promise<{ report: string[], cleanedText: string }> => {
    // 1. Check
    const issues: string[] = [];
    if (text.includes('*')) issues.push("Asteriscos detected (*)");
    if (text.match(/^-\s/m) || text.includes(' - ')) issues.push("Guiones detectados (-)");
    if (text.includes('#')) issues.push("Signos numeral detectados (#)");
    if (text.match(/^\d+\.\s/m)) issues.push("Numeración/Listas detectadas");

    if (issues.length === 0) return { report: [], cleanedText: text };

    // 2. Clean
    const response = await ai.models.generateContent({
        model: MODEL_TEXT,
        contents: `Limpia el siguiente texto ELIMINANDO estrictamente:
        - Asteriscos (*)
        - Guiones usados como viñetas o separadores excesivos (-)
        - Signos de numeral (#)
        - Numeración de listas (1., 2., etc) convirtiéndolas en prosa continua.
        
        NO cambies el contenido, solo el formato. Mantén los párrafos.
        
        TEXTO:
        ${text}`,
        config: {
            maxOutputTokens: 8192
        }
    });

    return {
        report: issues,
        cleanedText: response.text || text
    };
};

// --- Step 11: Humanize / Final Polish ---
export const humanizeFinalText = async (text: string): Promise<string> => {
    const response = await ai.models.generateContent({
        model: MODEL_TEXT,
        contents: `Reescribe el siguiente texto para que sea COMPLETAMENTE INDETECTABLE como IA y libre de plagio.
        
        INSTRUCCIONES AVANZADAS:
        1. **Perplejidad y Burstiness**: Alterna frases cortas y contundentes con oraciones largas y complejas. Rompe patrones rítmicos monótonos.
        2. **Vocabulario Humano**: Usa modismos sutiles, conectores variados y un tono profundamente natural (como un autor experto escribiendo un ensayo).
        3. **Estructura**: Mantén la lógica y las citas de página (Pág. X), pero cambia la sintaxis para que no parezca generado por máquina.
        4. **Tercera Persona**: Recuerda, sigues hablando de lo que dice "el autor" del libro fuente.
        
        TEXTO A REESCRIBIR:
        ${text}`,
        config: {
            maxOutputTokens: 8192,
            temperature: 0.85 // Higher temp for more natural variance
        }
    });
    
    return response.text || text;
};
