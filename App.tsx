
import React, { useState, useRef, useEffect } from 'react';
import { extractTextFromPDF } from './services/pdfService';
import { 
  analyzePdfStructure, 
  extractTopicQuotes, 
  generateCreativeText, 
  generateAudio, 
  searchTopicImages,
  verifySourceQuotes,
  verifyGeneratedContentCitations,
  correctGeneratedTextCitations,
  checkAndCleanFormatting,
  humanizeFinalText
} from './services/geminiService';
import { AppStep, PageContent, AnalyzedTopic, VoiceGender, ProjectData, SearchResult, VerificationResult, CitationCheckResult } from './types';

// Helper for File System Access API Types
interface FileSystemFileHandle {
  createWritable(): Promise<FileSystemWritableFileStream>;
  getFile(): Promise<File>;
}
interface FileSystemWritableFileStream extends WritableStream {
  write(data: any): Promise<void>;
  close(): Promise<void>;
}
declare global {
  interface Window {
    showSaveFilePicker?: (options?: any) => Promise<FileSystemFileHandle>;
    showOpenFilePicker?: (options?: any) => Promise<FileSystemFileHandle[]>;
  }
}

const App: React.FC = () => {
  // --- Global State ---
  const [step, setStep] = useState<AppStep>(AppStep.PROJECT_START);
  const [projectName, setProjectName] = useState<string>("");
  
  // PDF Data
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [pdfPages, setPdfPages] = useState<PageContent[]>([]);
  const [topics, setTopics] = useState<AnalyzedTopic[]>([]);
  
  // --- Topic Session State ---
  const [selectedTopic, setSelectedTopic] = useState<AnalyzedTopic | null>(null);
  const [currentQuotes, setCurrentQuotes] = useState<{ text: string; page: number }[]>([]);
  const [currentGeneratedText, setCurrentGeneratedText] = useState<string>("");
  const [generatedHistory, setGeneratedHistory] = useState<string[]>([]); 
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<{ text: string; sources: SearchResult[] } | null>(null);
  const [targetWordCount, setTargetWordCount] = useState<number>(2500);
  
  // --- Verification States ---
  const [sourceVerificationReport, setSourceVerificationReport] = useState<VerificationResult[] | null>(null);
  const [citationVerificationReport, setCitationVerificationReport] = useState<CitationCheckResult[] | null>(null);
  const [formatReport, setFormatReport] = useState<string[]>([]);
  
  // --- UI States ---
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState("");
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [fileHandle, setFileHandle] = useState<FileSystemFileHandle | null>(null);
  
  const audioRef = useRef<HTMLAudioElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);

  // --- Auto Save Logic (LocalStorage) ---
  useEffect(() => {
    if (step > AppStep.PROJECT_START && projectName) {
      const data: ProjectData = {
        version: 1,
        lastModified: Date.now(),
        projectName,
        step,
        fileName,
        pdfPages,
        topics,
        selectedTopic: selectedTopic || undefined,
        currentQuotes,
        currentGeneratedText,
        generatedHistory,
        imageSearchResults: searchResults || undefined,
      };
      localStorage.setItem(`dm_project_${projectName}`, JSON.stringify(data));
    }
  }, [step, projectName, fileName, pdfPages, topics, selectedTopic, currentQuotes, currentGeneratedText, generatedHistory, searchResults]);

  // --- Project Management Functions ---

  const handleCreateProject = () => {
    if (!projectName.trim()) {
      alert("Por favor, escribe un nombre para el proyecto.");
      return;
    }
    setStep(AppStep.UPLOAD);
  };

  const saveProjectToFile = async (silent: boolean = false) => {
    const data: ProjectData = {
      version: 1,
      lastModified: Date.now(),
      projectName,
      step,
      fileName,
      pdfPages,
      topics,
      selectedTopic: selectedTopic || undefined,
      currentQuotes,
      currentGeneratedText,
      generatedHistory,
      imageSearchResults: searchResults || undefined,
    };

    const jsonString = JSON.stringify(data, null, 2);

    try {
      if (fileHandle && fileHandle.createWritable) {
        const writable = await fileHandle.createWritable();
        await writable.write(jsonString);
        await writable.close();
        if (!silent) alert("Proyecto guardado (archivo actualizado).");
        return;
      }

      const blob = new Blob([jsonString], { type: "application/json" });
      
      if (window.showSaveFilePicker && !silent) {
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName: `${projectName.replace(/\s+/g, '_')}.json`,
            types: [{
              description: 'Daniel Medina Project',
              accept: { 'application/json': ['.json'] },
            }],
          });
          setFileHandle(handle);
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          return;
        } catch (err: any) {
          if (err.name === 'AbortError') return; 
        }
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${projectName.replace(/\s+/g, '_')}.json`; 
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
    } catch (error) {
      console.error("Error saving file:", error);
      if (!silent) alert("Error al guardar el archivo.");
    }
  };

  const handleLoadProject = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = event.target?.result as string;
        const data: ProjectData = JSON.parse(json);
        
        setProjectName(data.projectName);
        setFileName(data.fileName || "Archivo Recuperado");
        setPdfPages(data.pdfPages);
        setTopics(data.topics);
        setSelectedTopic(data.selectedTopic || null);
        setCurrentQuotes(data.currentQuotes);
        setCurrentGeneratedText(data.currentGeneratedText);
        setGeneratedHistory(data.generatedHistory);
        setSearchResults(data.imageSearchResults || null);
        setStep(data.step);
        setFileHandle(null);
        
        alert(`Proyecto "${data.projectName}" cargado correctamente.`);
      } catch (error) {
        console.error("Error cargando proyecto", error);
        alert("El archivo está dañado o no es compatible.");
      }
    };
    reader.readAsText(file);
  };

  // --- Step Handlers ---

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const selectedFile = e.target.files[0];
      if (selectedFile.size > 100 * 1024 * 1024) {
        alert("El archivo excede el límite de 100Mb");
        return;
      }
      setFile(selectedFile);
      setFileName(selectedFile.name);
    }
  };

  const goToIdentify = () => {
    if (file) setStep(AppStep.IDENTIFY);
  };

  const goToAnalyze = async () => {
    setIsLoading(true);
    setLoadingMessage("Paso 3: Analizando estructura del libro...");
    try {
      let pages = pdfPages;
      if (pages.length === 0 && file) {
         pages = await extractTextFromPDF(file);
         setPdfPages(pages);
      } else if (pages.length === 0 && !file) {
         throw new Error("No hay datos del PDF para analizar.");
      }

      const analyzedTopics = await analyzePdfStructure(pages);
      setTopics(analyzedTopics);
      setStep(AppStep.INDEX);
    } catch (error) {
      console.error(error);
      alert("Error en el análisis.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectTopic = async (topic: AnalyzedTopic) => {
    setSelectedTopic(topic);
    setIsLoading(true);
    setLoadingMessage(`Paso 5: Identificando fuentes únicas...`);
    
    try {
      const quotes = await extractTopicQuotes(topic.title, pdfPages);
      setCurrentQuotes(quotes);
      
      // Auto-Verify Sources immediately after extraction
      setLoadingMessage(`Paso 5: Verificando autenticidad de fuentes...`);
      const report = await verifySourceQuotes(quotes, pdfPages);
      setSourceVerificationReport(report);
      
      setCurrentGeneratedText(""); 
      setAudioUrl(null);
      setSearchResults(null);
      setStep(AppStep.TOPIC_SOURCES);
      
      // Auto-Download if perfect, otherwise wait for user correction
      const hasErrors = report.some(r => r.status !== 'VALID');
      if (!hasErrors) {
          downloadAsDoc(quotes.map(q => `"${q.text}" (Pág. ${q.page})`).join('\n\n'), `Fuentes_Verificadas_${topic.id}.doc`, `Fuentes: ${topic.title}`);
      }

    } catch (error) {
      console.error(error);
      alert("Error en proceso de fuentes.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleCorrectSources = async () => {
    if (!sourceVerificationReport) return;
    
    // Fix quotes based on report: Update pages or remove fakes
    const correctedQuotes = sourceVerificationReport
        .filter(r => r.status !== 'FAKE') // Remove fakes
        .map(r => {
            const quote = currentQuotes.find(q => q.text === r.originalQuote && q.page === r.originalPage);
            if (quote && r.status === 'INVALID_PAGE' && r.correctedPage) {
                return { ...quote, page: r.correctedPage };
            }
            return quote;
        })
        .filter((q): q is {text: string, page: number} => !!q);

    // Ensure uniqueness
    const uniqueQuotes = correctedQuotes.filter((q, index, self) => 
        index === self.findIndex((t) => (
            t.text === q.text && t.page === q.page
        ))
    );
    
    setCurrentQuotes(uniqueQuotes);
    setSourceVerificationReport(null); // Clear report after fix
    
    // Auto Download Corrected
    downloadAsDoc(uniqueQuotes.map(q => `"${q.text}" (Pág. ${q.page})`).join('\n\n'), `Fuentes_Corregidas_${selectedTopic?.id}.doc`, `Fuentes: ${selectedTopic?.title}`);
    alert("Fuentes corregidas y descargadas.");
  };

  const handleGenerateText = async () => {
    if (!selectedTopic) return;
    setIsLoading(true);
    setLoadingMessage(`Paso 6: Escribiendo nuevo texto original (${targetWordCount} palabras)...`);
    
    try {
      let text = await generateCreativeText(selectedTopic.title, currentQuotes, generatedHistory, targetWordCount);
      
      // Auto-Verify Citations
      setLoadingMessage(`Paso 6: Verificando citas en el texto...`);
      const report = await verifyGeneratedContentCitations(text, pdfPages);
      setCitationVerificationReport(report);
      
      setCurrentGeneratedText(text);
      setGeneratedHistory(prev => [...prev, text]);
      setStep(AppStep.TOPIC_GENERATION);

      const hasErrors = report.some(r => r.status === 'INVALID');
      if (!hasErrors) {
         downloadAsDoc(text, `Generado_Verificado_${selectedTopic.id}.doc`, selectedTopic.title);
      }

    } catch (error) {
      console.error(error);
      alert("Error generando texto.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleCorrectGeneratedText = async () => {
     if (!citationVerificationReport) return;
     setIsLoading(true);
     setLoadingMessage("Corrigiendo citas en el texto...");
     try {
        const fixedText = await correctGeneratedTextCitations(currentGeneratedText, citationVerificationReport);
        setCurrentGeneratedText(fixedText);
        setCitationVerificationReport(null);
        downloadAsDoc(fixedText, `Generado_Corregido_${selectedTopic?.id}.doc`, selectedTopic?.title || "");
        alert("Texto corregido y descargado.");
     } catch (e) {
         alert("Error corrigiendo texto.");
     } finally {
         setIsLoading(false);
     }
  };

  const handleGenerateAudio = async (gender: VoiceGender) => {
    setIsGeneratingAudio(true);
    try {
      const audioBuffer = await generateAudio(currentGeneratedText, gender);
      const blob = new Blob([audioBuffer], { type: 'audio/mp3' });
      const url = URL.createObjectURL(blob);
      setAudioUrl(url);
      // Do not navigate away, stay in Step 11
      setTimeout(() => {
        if (audioRef.current) {
           audioRef.current.src = url;
           audioRef.current.play().catch(e => console.log("Autoplay prevented", e));
        }
      }, 100);
    } catch (error) {
      console.error(error);
      alert("Error generando audio.");
    } finally {
      setIsGeneratingAudio(false);
    }
  };

  const handleSearchImages = async () => {
    if (!selectedTopic) return;
    setIsLoading(true);
    setLoadingMessage("Paso 8: Buscando referencias visuales...");
    try {
       const results = await searchTopicImages(selectedTopic.title, currentGeneratedText);
       setSearchResults(results);
    } catch (error) {
      alert("Error en la búsqueda.");
    } finally {
      setIsLoading(false);
    }
  };

  // --- Step 10 Check ---
  const handleFormatCheck = async () => {
      setStep(AppStep.TOPIC_FORMAT_CHECK);
      setIsLoading(true);
      try {
          const result = await checkAndCleanFormatting(currentGeneratedText);
          setFormatReport(result.report);
          if (result.report.length === 0) {
              // If clean, auto download
              downloadAsDoc(currentGeneratedText, `Formato_Limpio_${selectedTopic?.id}.doc`, selectedTopic?.title || "");
          }
      } finally {
          setIsLoading(false);
      }
  };

  const handleCleanFormat = async () => {
      setIsLoading(true);
      try {
          const result = await checkAndCleanFormatting(currentGeneratedText); // Run again to get cleaned text
          setCurrentGeneratedText(result.cleanedText);
          setFormatReport([]);
          downloadAsDoc(result.cleanedText, `Formato_Limpio_${selectedTopic?.id}.doc`, selectedTopic?.title || "");
          alert("Formato limpiado y descargado.");
      } finally {
          setIsLoading(false);
      }
  };

  // --- Step 11 Humanize ---
  const handleHumanize = async () => {
      setStep(AppStep.TOPIC_HUMANIZE);
      setIsLoading(true);
      setLoadingMessage("Paso 11: Humanizando texto para ser indetectable...");
      try {
          const humanText = await humanizeFinalText(currentGeneratedText);
          setCurrentGeneratedText(humanText);
          setAudioUrl(null); // Reset audio if text changes
          // Removed auto download here
      } finally {
          setIsLoading(false);
      }
  };

  const handleFinalizeProject = async () => {
    await saveProjectToFile(true); 
    alert("Proyecto guardado exitosamente. Volviendo al inicio.");
    setStep(AppStep.PROJECT_START);
    setFile(null);
    setFileName("");
    setPdfPages([]);
    setTopics([]);
    setSelectedTopic(null);
    setCurrentQuotes([]);
    setCurrentGeneratedText("");
    setAudioUrl(null);
    setSearchResults(null);
    setProjectName("");
    setFileHandle(null);
    setTargetWordCount(2500);
    setSourceVerificationReport(null);
    setCitationVerificationReport(null);
  };

  // --- Helpers ---
  const downloadAsDoc = (content: string, filename: string, title: string) => {
    const htmlContent = `
      <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
      <head><meta charset='utf-8'><title>${title}</title></head>
      <body><h1>${title}</h1>${content.replace(/\n/g, '<br>')}</body>
      </html>
    `;
    const blob = new Blob(['\ufeff', htmlContent], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadAudio = (url: string, filename: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // --- Components ---
  const PrimaryButton: React.FC<{ onClick: () => void; disabled?: boolean; children: React.ReactNode; className?: string }> = ({ onClick, disabled, children, className }) => (
    <button onClick={onClick} disabled={disabled} className={`bg-yellow-400 hover:bg-yellow-500 text-gray-900 font-bold py-3 px-6 rounded-lg shadow-md transform active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed ${className}`}>{children}</button>
  );
  const SecondaryButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
    <button onClick={onClick} className="bg-white border-2 border-gray-300 text-gray-600 font-semibold py-3 px-6 rounded-lg hover:bg-gray-50 transition-colors">{children}</button>
  );
  const SkipButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
    <button onClick={onClick} className="text-gray-400 hover:text-yellow-600 font-semibold px-4 py-3 underline decoration-2 underline-offset-4 transition-colors text-sm md:text-base">Saltar</button>
  );
  const ImageThumbnail: React.FC<{ src?: string; title: string }> = ({ src, title }) => (
    <div className="w-16 h-16 md:w-24 md:h-24 bg-gray-200 rounded-lg overflow-hidden shrink-0 border border-gray-300 flex items-center justify-center">
      {src ? <img src={src} alt={title} className="w-full h-full object-cover" onError={(e) => e.currentTarget.style.display = 'none'} /> : <div className="text-gray-400 text-xs text-center px-1"><div className="text-xl mb-1">🖼️</div>IMG</div>}
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-50 font-sans pb-20">
      {step > AppStep.PROJECT_START && (
        <header className="bg-white shadow-sm py-6 mb-8 border-b border-yellow-400 border-b-4 sticky top-0 z-10">
          <div className="max-w-4xl mx-auto px-4 flex justify-between items-center">
            <div className="overflow-hidden mr-4">
               <h1 className="text-sm md:text-lg font-extrabold text-gray-900 tracking-tight truncate">Creando textos con Daniel Medina</h1>
               <div className="text-xs text-gray-500 truncate">Proyecto: {projectName}</div>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => saveProjectToFile(false)} className="text-xs font-bold flex items-center gap-1 bg-gray-800 hover:bg-gray-900 text-white px-4 py-2 rounded-lg transition-colors shadow-sm">💾 Guardar</button>
              <div className="text-sm font-bold text-yellow-600 bg-yellow-50 px-3 py-1 rounded-full whitespace-nowrap">Paso {step === AppStep.INDEX ? '4' : step}</div>
            </div>
          </div>
        </header>
      )}

      <main className="max-w-4xl mx-auto px-4">
        {isLoading && (
          <div className="fixed inset-0 bg-white/90 z-50 flex flex-col items-center justify-center">
             <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-yellow-400 mb-4"></div>
             <p className="text-xl font-bold text-gray-700 animate-pulse text-center max-w-md">{loadingMessage}</p>
          </div>
        )}

        {/* STEP 0, 1, 2, 4 Omitted for brevity (unchanged logic mostly) */}
        {step === AppStep.PROJECT_START && (
          <div className="min-h-screen flex flex-col items-center justify-center animate-fadeIn">
            <div className="w-full max-w-md bg-white p-8 rounded-2xl shadow-xl border border-gray-100 text-center">
              <h1 className="text-2xl font-extrabold text-gray-900 mb-2">Bienvenido</h1>
              <p className="text-gray-500 mb-8">Creando textos teniendo un libro fuente con Daniel Medina</p>
              <div className="space-y-6">
                   <label className="block text-left text-sm font-bold text-gray-700 mb-2">Nombre del Proyecto</label>
                   <input type="text" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Ej. Análisis Historia..." className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:border-yellow-400 outline-none" />
                   <PrimaryButton onClick={handleCreateProject} className="w-full mt-4" disabled={!projectName.trim()}>Crear Proyecto</PrimaryButton>
                   <input type="file" accept=".json,.medinai" ref={projectInputRef} className="hidden" onChange={handleLoadProject} />
                   <SecondaryButton onClick={() => projectInputRef.current?.click()}>📂 Abrir Proyecto (.json)</SecondaryButton>
              </div>
            </div>
          </div>
        )}

        {step === AppStep.UPLOAD && (
          <div className="animate-fadeIn">
             <div className="flex items-center gap-4 mb-6"><button onClick={() => setStep(AppStep.PROJECT_START)} className="text-gray-500 hover:text-yellow-600 text-xl transition-colors px-2 py-1">←</button><h2 className="text-3xl font-bold text-gray-900">1. Subir Libro PDF</h2></div>
            <div className="bg-white p-10 rounded-2xl shadow-lg border border-gray-100 text-center">
                <input type="file" accept="application/pdf" onChange={handleFileChange} className="mb-4 block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-yellow-50 file:text-yellow-700 hover:file:bg-yellow-100" />
                {(fileName || file) && <PrimaryButton onClick={goToIdentify} className="w-full md:w-1/2">Continuar al Paso 2</PrimaryButton>}
            </div>
          </div>
        )}

        {step === AppStep.IDENTIFY && (
          <div className="animate-fadeIn">
            <h2 className="text-3xl font-bold text-gray-900 mb-6">2. Identificación</h2>
            <div className="bg-white p-8 rounded-2xl shadow-lg border border-gray-100">
              <p className="text-xl font-bold mb-8">{fileName}</p>
              <div className="flex gap-4"><SecondaryButton onClick={() => setStep(AppStep.UPLOAD)}>Retroceder</SecondaryButton><SkipButton onClick={goToAnalyze} /><PrimaryButton onClick={goToAnalyze} className="flex-1">Confirmar y Analizar</PrimaryButton></div>
            </div>
          </div>
        )}

        {step === AppStep.INDEX && (
          <div className="animate-fadeIn">
            <div className="flex justify-between items-end mb-6"><h2 className="text-3xl font-bold text-gray-900">4. Índice de Temas</h2><SecondaryButton onClick={goToAnalyze}>🔄 Generar Nuevos Temas</SecondaryButton></div>
            <div className="grid gap-4">{topics.map((topic) => (<div key={topic.id} className="bg-white p-6 rounded-xl shadow-sm border border-gray-200 flex flex-col md:flex-row justify-between items-center gap-4"><div><h3 className="font-bold text-lg text-gray-900">{topic.title}</h3></div><PrimaryButton onClick={() => handleSelectTopic(topic)} className="shrink-0 text-sm py-2">Seleccionar</PrimaryButton></div>))}</div>
          </div>
        )}

        {/* STEP 5: SOURCES */}
        {step === AppStep.TOPIC_SOURCES && selectedTopic && (
          <div className="animate-fadeIn">
            <div className="flex items-center gap-2 mb-2 text-yellow-600 font-bold uppercase text-sm">Tema Actual: {selectedTopic.title}</div>
            <h2 className="text-3xl font-bold text-gray-900 mb-6">5. Fuentes Verificadas</h2>
            
            {sourceVerificationReport && sourceVerificationReport.some(r => r.status !== 'VALID') && (
                <div className="bg-red-50 border border-red-200 p-4 rounded-xl mb-6">
                    <h3 className="font-bold text-red-800 flex items-center gap-2">⚠️ Informe de Verificación</h3>
                    <p className="text-sm text-red-600 mb-4">Se detectaron problemas en las fuentes. Por favor revise y corrija.</p>
                    <ul className="space-y-2 max-h-40 overflow-y-auto mb-4">
                        {sourceVerificationReport.filter(r => r.status !== 'VALID').map((r, i) => (
                            <li key={i} className="text-xs text-red-700">
                                <span className="font-bold">{r.status}:</span> "{r.originalQuote.substring(0, 50)}..." 
                                {r.correctedPage && <span> (Correcto: Pág {r.correctedPage})</span>}
                            </li>
                        ))}
                    </ul>
                    <button onClick={handleCorrectSources} className="bg-red-600 hover:bg-red-700 text-white font-bold py-2 px-4 rounded-lg text-sm">Corregir Fuentes Automáticamente</button>
                </div>
            )}

            {(!sourceVerificationReport || !sourceVerificationReport.some(r => r.status !== 'VALID')) && (
                <div className="flex justify-end mb-4">
                  <button 
                    onClick={() => downloadAsDoc(currentQuotes.map(q => `"${q.text}" (Pág. ${q.page})`).join('\n\n'), `Fuentes_Verificadas_${selectedTopic.id}.doc`, `Fuentes: ${selectedTopic.title}`)} 
                    className="text-blue-600 hover:text-blue-800 font-bold underline text-sm flex items-center gap-1"
                  >
                    📄 Descargar Fuentes (.doc)
                  </button>
                </div>
            )}

            <div className="bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden mb-8">
              <div className="p-6 max-h-[400px] overflow-y-auto custom-scrollbar">
                  <ul className="space-y-4">
                    {currentQuotes.map((quote, idx) => (
                      <li key={idx} className="bg-gray-50 p-4 rounded-lg border border-gray-200 text-gray-700 italic text-sm">"{quote.text}" <div className="mt-2 text-right font-bold text-gray-400 text-xs">Página {quote.page}</div></li>
                    ))}
                  </ul>
              </div>
            </div>
            
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200 mb-6">
               <label className="block font-bold text-gray-700 mb-2">Extensión del Texto (Palabras)</label>
               <div className="flex items-center gap-4">
                  <input type="range" min="500" max="10000" step="100" value={targetWordCount} onChange={(e) => setTargetWordCount(parseInt(e.target.value))} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-yellow-400" />
                  <div className="font-bold text-xl text-yellow-600 w-24 text-right">{targetWordCount}</div>
               </div>
            </div>

            <div className="flex flex-wrap gap-4 items-center">
              <SecondaryButton onClick={() => setStep(AppStep.INDEX)}>Retroceder</SecondaryButton>
              <SkipButton onClick={handleGenerateText} />
              <PrimaryButton onClick={handleGenerateText} className="flex-1">Generar Nuevo Texto (Ir al Paso 6)</PrimaryButton>
            </div>
          </div>
        )}

        {/* STEP 6: GENERATION */}
        {step === AppStep.TOPIC_GENERATION && selectedTopic && (
          <div className="animate-fadeIn">
             <div className="flex items-center gap-2 mb-2 text-yellow-600 font-bold uppercase text-sm">Tema Actual: {selectedTopic.title}</div>
            <h2 className="text-3xl font-bold text-gray-900 mb-6">6. Texto Generado</h2>
            
            {citationVerificationReport && citationVerificationReport.some(r => r.status === 'INVALID') && (
                <div className="bg-red-50 border border-red-200 p-4 rounded-xl mb-6">
                    <h3 className="font-bold text-red-800">⚠️ Errores de Citación Detectados</h3>
                    <p className="text-sm text-red-600 mb-2">Algunas citas no coinciden con la página fuente.</p>
                    <button onClick={handleCorrectGeneratedText} className="bg-red-600 hover:bg-red-700 text-white font-bold py-2 px-4 rounded-lg text-sm">Corregir Texto y Descargar</button>
                </div>
            )}
            
            <div className="flex justify-end mb-4 gap-2">
                {/* Correction button separate from warning box if user wants to force check/correct again, or just download */}
                {citationVerificationReport && citationVerificationReport.some(r => r.status === 'INVALID') ? null : (
                    <button 
                        onClick={() => downloadAsDoc(currentGeneratedText, `Generado_${selectedTopic.id}.doc`, selectedTopic.title)} 
                        className="text-blue-600 hover:text-blue-800 font-bold underline text-sm flex items-center gap-1"
                    >
                        📄 Descargar Texto (.doc)
                    </button>
                )}
            </div>

            <div className="bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden mb-8">
              <div className="p-8 max-h-[500px] overflow-y-auto custom-scrollbar prose prose-lg max-w-none">
                {currentGeneratedText.split('\n').map((para, i) => <p key={i} className="mb-4 text-justify leading-relaxed text-gray-700">{para}</p>)}
              </div>
            </div>

            <div className="flex flex-wrap gap-4 items-center">
              <SecondaryButton onClick={() => setStep(AppStep.TOPIC_SOURCES)}>Retroceder</SecondaryButton>
              <SkipButton onClick={() => setStep(AppStep.TOPIC_IMAGES)} />
              <PrimaryButton onClick={() => setStep(AppStep.TOPIC_IMAGES)} className="flex-1">Continuar al Paso 8 (Imágenes)</PrimaryButton>
            </div>
          </div>
        )}

        {/* STEP 7: AUDIO - REMOVED FROM MAIN FLOW (Logic moved to Step 11) */}
        
        {/* STEP 8: IMAGES */}
        {step === AppStep.TOPIC_IMAGES && selectedTopic && (
          <div className="animate-fadeIn">
            <h2 className="text-3xl font-bold text-gray-900 mb-6">8. Referencias Visuales</h2>
            <div className="bg-white p-8 rounded-2xl shadow-lg border border-gray-100 mb-8">
               {!searchResults ? (
                 <div className="text-center py-12">
                   <div className="text-6xl mb-4">🖼️</div>
                   <PrimaryButton onClick={handleSearchImages}>🔍 Buscar Referencias Visuales</PrimaryButton>
                 </div>
               ) : (
                 <div className="space-y-3">
                    {searchResults.sources.map((source, idx) => (
                        <a key={idx} href={source.uri} target="_blank" rel="noopener noreferrer" className="block p-4 border border-gray-200 rounded-lg hover:bg-yellow-50 flex gap-4">
                            <ImageThumbnail src={source.thumbnail} title={source.title} />
                            <div className="truncate font-bold text-blue-600">{source.title}</div>
                        </a>
                    ))}
                    <div className="mt-6 text-center"><SecondaryButton onClick={handleSearchImages}>🔄 Buscar Nuevamente</SecondaryButton></div>
                 </div>
               )}
            </div>
            <div className="flex flex-wrap gap-4 items-center">
               <SecondaryButton onClick={() => setStep(AppStep.TOPIC_GENERATION)}>Retroceder</SecondaryButton>
               <SkipButton onClick={() => setStep(AppStep.TOPIC_INTEGRATION)} />
               <PrimaryButton onClick={() => setStep(AppStep.TOPIC_INTEGRATION)} className="flex-1">Continuar al Paso 9</PrimaryButton>
            </div>
          </div>
        )}

        {/* STEP 9: LIST */}
        {step === AppStep.TOPIC_INTEGRATION && selectedTopic && (
          <div className="animate-fadeIn">
            <h2 className="text-3xl font-bold text-gray-900 mb-6">9. Enlaces de Imágenes</h2>
            <div className="bg-white p-8 rounded-2xl shadow-lg border border-gray-100 mb-8">
                <ul className="space-y-3">
                   {searchResults?.sources.map((source, idx) => (
                      <li key={idx} className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg border border-gray-200"><span className="text-yellow-500 font-bold mt-1">🔗</span><a href={source.uri} target="_blank" rel="noopener noreferrer" className="font-bold text-blue-600 hover:underline truncate">{source.title}</a></li>
                   ))}
                </ul>
            </div>
            <div className="flex flex-wrap gap-4 items-center">
               <SecondaryButton onClick={() => setStep(AppStep.TOPIC_IMAGES)}>Retroceder</SecondaryButton>
               <PrimaryButton onClick={handleFormatCheck} className="flex-1">Ir al Paso 10 (Verificar Formato)</PrimaryButton>
            </div>
          </div>
        )}

        {/* STEP 10: FORMAT CHECK */}
        {step === AppStep.TOPIC_FORMAT_CHECK && selectedTopic && (
            <div className="animate-fadeIn">
                <h2 className="text-3xl font-bold text-gray-900 mb-6">10. Verificación de Formato</h2>
                <div className="bg-white p-8 rounded-2xl shadow-lg border border-gray-100 mb-8">
                    {formatReport.length > 0 ? (
                        <div className="text-center">
                            <div className="text-5xl mb-4">🧹</div>
                            <h3 className="text-xl font-bold text-gray-800 mb-4">Se detectaron elementos de formato no deseados:</h3>
                            <ul className="mb-6 inline-block text-left bg-red-50 p-4 rounded-lg border border-red-100">
                                {formatReport.map((issue, i) => <li key={i} className="text-red-700 font-bold">• {issue}</li>)}
                            </ul>
                            <div>
                                <PrimaryButton onClick={handleCleanFormat}>Limpiar Formato y Descargar</PrimaryButton>
                            </div>
                        </div>
                    ) : (
                        <div className="text-center text-green-600 py-8">
                             <div className="text-5xl mb-4">✅</div>
                             <h3 className="text-xl font-bold">El formato está limpio.</h3>
                             <p className="text-sm text-gray-500">No se encontraron asteriscos, guiones ni listas.</p>
                        </div>
                    )}
                </div>
                <div className="flex flex-wrap gap-4 items-center">
                   <SecondaryButton onClick={() => setStep(AppStep.TOPIC_INTEGRATION)}>Retroceder</SecondaryButton>
                   <PrimaryButton onClick={handleHumanize} className="flex-1">Ir al Paso 11 (Humanizar)</PrimaryButton>
                </div>
            </div>
        )}

        {/* STEP 11: HUMANIZE & FINALIZE */}
        {step === AppStep.TOPIC_HUMANIZE && selectedTopic && (
            <div className="animate-fadeIn">
                <h2 className="text-3xl font-bold text-gray-900 mb-6">11. Versión Final (Indetectable IA)</h2>
                <div className="bg-white p-8 rounded-2xl shadow-lg border border-gray-100 mb-8">
                     <div className="bg-purple-50 p-6 rounded-xl mb-6 text-center border border-purple-100">
                        <h3 className="font-bold text-purple-900 text-lg mb-2">✨ Texto Humanizado y Listo</h3>
                        <p className="text-purple-700 text-sm mb-4">El texto ha sido reescrito para fluidez natural y cero plagio. Revise y descargue.</p>
                        <button 
                          onClick={() => downloadAsDoc(currentGeneratedText, `Final_Humanizado_${selectedTopic.id}.docx`, selectedTopic.title)}
                          className="bg-purple-600 hover:bg-purple-700 text-white font-bold py-2 px-6 rounded-lg shadow-md flex items-center gap-2 mx-auto"
                        >
                          <span>📥</span> Descargar Archivo Final (.docx)
                        </button>
                     </div>
                     <div className="bg-gray-100 p-4 rounded-t-lg border-b border-gray-200 font-bold text-gray-600 text-sm">Vista Previa del Documento:</div>
                     <div className="prose prose-sm max-w-none text-gray-800 p-6 bg-white rounded-b-lg h-96 overflow-y-auto border border-gray-200 shadow-inner leading-relaxed">
                        {currentGeneratedText.split('\n').map((p,i) => <p key={i} className="mb-3">{p}</p>)}
                     </div>
                </div>
                
                {/* Audio Generation Logic moved here from Step 6/7 */}
                <div className="bg-gray-900 text-white rounded-2xl shadow-xl p-8 text-center mb-8">
                   <h3 className="text-xl font-bold mb-6 flex items-center justify-center gap-2"><span className="text-2xl">🎙️</span> Generar Audio del Texto Final</h3>
                   
                   {isGeneratingAudio && <div className="text-yellow-400 animate-pulse font-bold mb-4">Generando audio, esto puede tomar un momento...</div>}
                   
                   {audioUrl ? (
                     <div className="w-full max-w-2xl mx-auto space-y-6 animate-fadeIn">
                       <audio ref={audioRef} controls src={audioUrl} className="w-full h-14 rounded-lg" />
                       <button onClick={() => downloadAudio(audioUrl, `Audio_${selectedTopic.id}.mp3`)} className="inline-flex items-center gap-2 bg-yellow-400 hover:bg-yellow-500 text-gray-900 font-bold px-6 py-3 rounded-full transition-all">⬇️ Descargar MP3</button>
                       <button onClick={() => setAudioUrl(null)} className="block mx-auto text-sm text-gray-400 hover:text-white underline mt-2">Generar otro audio</button>
                     </div>
                   ) : (
                     <div className="flex gap-4 justify-center">
                       <PrimaryButton onClick={() => handleGenerateAudio('Male')} disabled={isGeneratingAudio} className="flex-1 max-w-xs">🎧 Audio Hombre</PrimaryButton>
                       <PrimaryButton onClick={() => handleGenerateAudio('Female')} disabled={isGeneratingAudio} className="flex-1 max-w-xs bg-pink-400 hover:bg-pink-500">🎧 Audio Mujer</PrimaryButton>
                     </div>
                   )}
                </div>

                <div className="flex flex-wrap gap-4 items-center">
                   <SecondaryButton onClick={() => setStep(AppStep.TOPIC_FORMAT_CHECK)}>Retroceder</SecondaryButton>
                   <button 
                      onClick={handleFinalizeProject}
                      className="flex-1 bg-green-600 hover:bg-green-700 text-white font-bold py-4 px-6 rounded-lg shadow-lg text-lg transform active:scale-[0.98] transition-all"
                   >
                      🏁 Guardar Proyecto y Finalizar
                   </button>
                </div>
            </div>
        )}

      </main>
      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 8px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: #f1f1f1; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .animate-fadeIn { animation: fadeIn 0.4s ease-out forwards; }
      `}</style>
    </div>
  );
};

export default App;
