import React, { useState, useRef } from 'react';
import * as MP4Muxer from 'mp4-muxer';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Upload, 
  Download, 
  FileVideo, 
  Settings, 
  ShieldCheck, 
  Loader2, 
  AlertCircle,
  FileCode,
  Binary,
  ArrowRightLeft,
  ChevronRight
} from 'lucide-react';

// Constantes de codificação
const BLOCK_SIZE = 4; // Blocos de 4x4 para resistência à compressão
const WIDTH = 1280;
const HEIGHT = 720;
const COLS = WIDTH / BLOCK_SIZE;
const ROWS = HEIGHT / BLOCK_SIZE;
const BITS_PER_FRAME = COLS * ROWS;
const BYTES_PER_FRAME = Math.floor(BITS_PER_FRAME / 8);

enum Tab {
  ENCODE = 'encode',
  DECODE = 'decode'
}

export default function App() {
  const [tab, setTab] = useState<Tab>(Tab.ENCODE);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const encodeFile = async (file: File) => {
    if (loading) return;
    
    if (typeof VideoEncoder === 'undefined') {
      setError('Seu navegador não suporta a API WebCodecs. Use Chrome ou Edge.');
      return;
    }

    setLoading(true);
    setError(null);
    setProgress(0);
    setStatus('Preparando dados...');

    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const extension = file.name.split('.').pop() || 'bin';
      const extEncoder = new TextEncoder();
      const extData = extEncoder.encode(extension);
      
      // Cabeçalho refinado: 
      // [4 bytes: Tamanho Total] 
      // [1 byte: Tamanho da Extensão] 
      // [extData: String da Extensão] 
      // [Dados...]
      const headerSize = 4 + 1 + extData.length;
      const dataWithHeader = new Uint8Array(headerSize + data.length);
      const view = new DataView(dataWithHeader.buffer);
      
      view.setUint32(0, data.length);
      view.setUint8(4, extData.length);
      dataWithHeader.set(extData, 5);
      dataWithHeader.set(data, headerSize);

      const framesNeeded = Math.ceil(dataWithHeader.length / BYTES_PER_FRAME);
      const canvas = canvasRef.current!;
      const ctx = canvas.getContext('2d', { alpha: false })!;

      let muxer = new MP4Muxer.Muxer({
        target: new MP4Muxer.ArrayBufferTarget(),
        video: {
          codec: 'avc', 
          width: WIDTH,
          height: HEIGHT
        },
        fastStart: 'in-memory'
      });

      let encoder = new VideoEncoder({
        output: (chunk, metadata) => muxer.addVideoChunk(chunk, metadata),
        error: (e) => setError('Erro no Encoder: ' + e.message)
      });

      encoder.configure({
        codec: 'avc1.4D401F',
        width: WIDTH,
        height: HEIGHT,
        bitrate: 25_000_000, 
        framerate: 30
      });

      for (let f = 0; f < framesNeeded; f++) {
        if (f % 5 === 0) {
          setProgress(Math.floor((f / framesNeeded) * 100));
          setStatus(`Codificando: Frame ${f + 1}/${framesNeeded}`);
        }

        ctx.fillStyle = 'black';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);

        const frameStart = f * BYTES_PER_FRAME;
        const frameEnd = Math.min(frameStart + BYTES_PER_FRAME, dataWithHeader.length);
        const frameData = dataWithHeader.slice(frameStart, frameEnd);

        for (let i = 0; i < frameData.length; i++) {
          const byte = frameData[i];
          for (let bit = 7; bit >= 0; bit--) {
            const val = (byte >> bit) & 1;
            const bitIndex = i * 8 + (7 - bit);
            const x = (bitIndex % COLS) * BLOCK_SIZE;
            const y = Math.floor(bitIndex / COLS) * BLOCK_SIZE;
            if (y >= HEIGHT) break;
            ctx.fillStyle = val === 1 ? 'white' : 'black';
            ctx.fillRect(x, y, BLOCK_SIZE, BLOCK_SIZE);
          }
        }

        const videoFrame = new VideoFrame(canvas, { 
          timestamp: (f * 1000 / 30) * 1000,
          duration: (1000 / 30) * 1000 
        });
        encoder.encode(videoFrame, { keyFrame: f % 150 === 0 });
        videoFrame.close();
        if (f % 60 === 0) await new Promise(r => setTimeout(r, 0));
      }

      await encoder.flush();
      muxer.finalize();

      const { buffer } = muxer.target as MP4Muxer.ArrayBufferTarget;
      const url = URL.createObjectURL(new Blob([buffer], { type: 'video/mp4' }));
      
      const link = document.createElement('a');
      link.href = url;
      link.download = `${file.name.split('.')[0]}_store.mp4`;
      link.click();

      setStatus('Vídeo gerado com sucesso!');
      setProgress(100);
    } catch (err: any) {
      setError('Erro: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const decodeVideo = async (file: File) => {
    if (loading) return;
    setLoading(true);
    setError(null);
    setProgress(0);
    setStatus('Lendo arquivo de vídeo...');

    try {
      const video = videoRef.current!;
      const canvas = canvasRef.current!;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      
      const videoURL = URL.createObjectURL(file);
      video.src = videoURL;
      
      await new Promise((resolve) => {
        video.onloadedmetadata = resolve;
      });
      
      const totalFrames = Math.floor(video.duration * 30);
      const reconstructedBytes: number[] = [];

      for (let f = 0; f < totalFrames; f++) {
        if (f % 5 === 0) {
          setProgress(Math.floor((f / totalFrames) * 100));
          setStatus(`Recuperando frames: ${f + 1}/${totalFrames}`);
        }

        video.currentTime = (f / 30) + 0.01;
        await new Promise(r => {
          const seeked = () => {
            video.removeEventListener('seeked', seeked);
            r(null);
          };
          video.addEventListener('seeked', seeked);
        });

        ctx.drawImage(video, 0, 0);
        const imgData = ctx.getImageData(0, 0, WIDTH, HEIGHT).data;

        for (let b = 0; b < BYTES_PER_FRAME; b++) {
          let byte = 0;
          for (let bit = 0; bit < 8; bit++) {
            const bitIndex = b * 8 + bit;
            const x = (bitIndex % COLS) * BLOCK_SIZE + (BLOCK_SIZE / 2);
            const y = Math.floor(bitIndex / COLS) * BLOCK_SIZE + (BLOCK_SIZE / 2);
            if (y >= HEIGHT) break;
            const idx = (Math.floor(y) * WIDTH + Math.floor(x)) * 4;
            const avg = (imgData[idx] + imgData[idx+1] + imgData[idx+2]) / 3;
            byte = (byte << 1) | (avg > 127 ? 1 : 0);
          }
          reconstructedBytes.push(byte);
        }
      }

      const fullData = new Uint8Array(reconstructedBytes);
      const view = new DataView(fullData.buffer);
      const originalSize = view.getUint32(0);
      const extLen = view.getUint8(4);
      const extData = fullData.slice(5, 5 + extLen);
      const extension = new TextDecoder().decode(extData);
      
      const headerSize = 4 + 1 + extLen;
      const finalData = fullData.slice(headerSize, headerSize + originalSize);

      // Determinar MIME type baseado na extensão
      const mimeMap: Record<string, string> = {
        'mp4': 'video/mp4', 'mov': 'video/quicktime', 'mkv': 'video/x-matroska',
        'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg',
        'pdf': 'application/pdf', 'zip': 'application/zip'
      };
      const mimeType = mimeMap[extension.toLowerCase()] || 'application/octet-stream';

      const blob = new Blob([finalData], { type: mimeType });
      const downloadURL = URL.createObjectURL(blob);
      
      const link = document.createElement('a');
      link.href = downloadURL;
      link.download = `recuperado_${Date.now()}.${extension}`;
      link.click();
      
      setStatus(`Arquivo .${extension} recuperado!`);
      setProgress(100);
    } catch (err: any) {
      setError('Erro na decodificação: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (tab === Tab.ENCODE) encodeFile(file);
    else decodeVideo(file);
    e.target.value = '';
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-white font-sans overflow-x-hidden selection:bg-blue-500/30">
      {/* Background decoration */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div className="absolute top-0 left-1/4 w-[500px] h-[500px] bg-blue-600/10 rounded-full blur-[120px]" />
        <div className="absolute bottom-0 right-1/4 w-[500px] h-[500px] bg-purple-600/10 rounded-full blur-[120px]" />
      </div>

      <main className="relative z-10 max-w-5xl mx-auto px-6 py-20">
        <header className="flex flex-col items-center text-center space-y-6 mb-20">
          <motion.div 
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="px-4 py-1.5 rounded-full bg-white/5 border border-white/10 text-neutral-400 text-xs font-bold tracking-widest uppercase flex items-center gap-2"
          >
            <ShieldCheck size={14} className="text-blue-500" />
            Infraestrutura Local (Zero Cloud)
          </motion.div>
          
          <motion.h1 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-6xl md:text-8xl font-bold tracking-tighter"
          >
            Infini<span className="text-blue-500">Store</span>
          </motion.h1>
          
          <motion.p 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.2 }}
            className="text-neutral-400 text-lg max-w-2xl mx-auto"
          >
            Transforme dados em luz. Armazene arquivos como fluxos de vídeo impossíveis de deletar.
          </motion.p>
        </header>

        <section className="bg-neutral-900 border border-white/10 rounded-[32px] shadow-2xl">
          <div className="flex border-b border-white/5">
            {[Tab.ENCODE, Tab.DECODE].map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`flex-1 py-6 font-semibold transition-all flex items-center justify-center gap-3 ${tab === t ? 'bg-white/5 text-white' : 'text-neutral-500 hover:text-neutral-300'}`}
              >
                {t === Tab.ENCODE ? <FileCode size={20} /> : <FileVideo size={20} />}
                {t === Tab.ENCODE ? 'Codificar' : 'Decodificar'}
              </button>
            ))}
          </div>

          <div className="p-8 md:p-16">
            <AnimatePresence mode="wait">
              <motion.div
                key={tab}
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.2 }}
              >
                <label className={`group relative block w-full aspect-video md:aspect-[21/9] border-2 border-dashed rounded-3xl transition-all cursor-pointer ${loading ? 'border-blue-500/30 bg-blue-500/5' : 'border-neutral-800 hover:border-blue-500/50 hover:bg-white/5'}`}>
                  <input 
                    type="file" 
                    className="hidden" 
                    onChange={handleFileChange}
                    disabled={loading}
                    accept={tab === Tab.DECODE ? "video/mp4" : "*"}
                  />
                  
                  <div className="absolute inset-0 flex flex-col items-center justify-center space-y-6">
                    {loading ? (
                      <div className="flex flex-col items-center gap-6">
                        <div className="w-20 h-20 rounded-full border-4 border-neutral-800 border-t-blue-500 animate-spin" />
                        <div className="text-center">
                          <p className="text-3xl font-bold font-mono">{progress}%</p>
                          <p className="text-neutral-400 mt-1 uppercase tracking-widest text-xs font-bold">{status}</p>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="w-20 h-20 bg-neutral-800 rounded-2xl flex items-center justify-center group-hover:scale-110 group-hover:bg-blue-500/20 transition-all duration-500 border border-white/5">
                          {tab === Tab.ENCODE ? <Upload size={32} /> : <FileVideo size={32} />}
                        </div>
                        <div className="text-center">
                          <h3 className="text-2xl font-bold">
                            {tab === Tab.ENCODE ? 'Explorar Arquivo' : 'Carregar Vídeo'}
                          </h3>
                          <p className="text-neutral-500 mt-2">Clique ou arraste para iniciar o processo</p>
                        </div>
                      </>
                    )}
                  </div>
                </label>
              </motion.div>
            </AnimatePresence>

            {error && (
              <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-8 p-6 bg-red-500/10 border border-red-500/20 rounded-2xl flex gap-4 text-red-500"
              >
                <AlertCircle className="shrink-0" />
                <p className="text-sm font-medium">{error}</p>
              </motion.div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 bg-white/5 border-t border-white/10">
            <div className="p-8 flex items-start gap-4">
              <Binary className="text-blue-500 mt-1" size={24} />
              <div>
                <p className="text-xs font-bold text-neutral-500 uppercase tracking-widest mb-1">Taxa de Dados</p>
                <p className="text-lg font-medium">7.2 KB / Frame</p>
              </div>
            </div>
            <div className="p-8 flex items-start gap-4 border-y md:border-y-0 md:border-x border-white/10">
              <Settings className="text-purple-500 mt-1" size={24} />
              <div>
                <p className="text-xs font-bold text-neutral-500 uppercase tracking-widest mb-1">Robustez</p>
                <p className="text-lg font-medium">Blocos de 4x4px</p>
              </div>
            </div>
            <div className="p-8 flex items-start gap-4">
              <ArrowRightLeft className="text-emerald-500 mt-1" size={24} />
              <div>
                <p className="text-xs font-bold text-neutral-500 uppercase tracking-widest mb-1">Motor</p>
                <p className="text-lg font-medium">Pure WebCodecs</p>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-20 grid md:grid-cols-2 gap-16">
          <div className="space-y-6">
            <h3 className="text-2xl font-bold underline decoration-blue-500 decoration-4 underline-offset-8">A Solução Light</h3>
            <p className="text-neutral-400 leading-relaxed">
              O uso do FFmpeg no navegador é pesado e instável devido às políticas de isolamento de origem. Ao migrar para <strong>WebCodecs</strong> e <strong>mp4-muxer</strong>, reduzimos o peso do app de 30MB para menos de 100KB, mantendo a performance nativa.
            </p>
          </div>
          <div className="space-y-6">
            <h3 className="text-2xl font-bold">Por que o formato vídeo?</h3>
            <p className="text-neutral-400 leading-relaxed">
              Plataformas de vídeo oferecem armazenamento ilimitado e gratuito. Ao converter binários em padrões visuais, você pode usar essas plataformas como um HDD infinito, desde que o vídeo seja codificado de forma resiliente à compressão.
            </p>
          </div>
        </section>
      </main>

      {/* Hidden processing elements */}
      <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} className="fixed pointer-events-none opacity-0" />
      <video ref={videoRef} className="fixed pointer-events-none opacity-0" muted playsInline />
    </div>
  );
}
