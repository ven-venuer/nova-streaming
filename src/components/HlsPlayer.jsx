import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Loader2 } from 'lucide-react';
import { validateDirectStreamUrl } from '../streaming/urlValidator.js';

const MAX_NETWORK_RETRIES = 2;
const MAX_MEDIA_RETRIES = 2;

export default function HlsPlayer({ src, poster, autoPlay = true, onError }) {
  const videoRef = useRef(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    const checked = validateDirectStreamUrl(src, { allowRelative: true });
    if (!checked.valid) {
      const msg = checked.error || 'Invalid stream URL.';
      setError(msg);
      setLoading(false);
      onErrorRef.current?.(msg);
      return;
    }

    let hls = null;
    let disposed = false;
    let networkRetries = 0;
    let mediaRetries = 0;

    setLoading(true);
    setError(null);

    const handleLoadedMetadata = () => {
      if (disposed) return;
      setLoading(false);
      if (autoPlay) {
        video.play().catch(() => {});
      }
    };

    const handleVideoError = () => {
      if (disposed) return;
      const msg = 'Failed to load video stream.';
      setError(msg);
      setLoading(false);
      onErrorRef.current?.(msg);
    };

    const isHlsStream = checked.format === 'hls' || checked.format === 'unknown';

    if (isHlsStream && Hls.isSupported()) {
      hls = new Hls({
        maxLoadingDelay: 4,
        minAutoBitrate: 0,
      });

      hls.loadSource(checked.url);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (disposed) return;
        setLoading(false);
        if (autoPlay) {
          video.play().catch(() => {});
        }
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (disposed || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < MAX_NETWORK_RETRIES) {
          networkRetries += 1;
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < MAX_MEDIA_RETRIES) {
          mediaRetries += 1;
          hls.recoverMediaError();
        } else {
          hls.destroy();
          hls = null;
          const msg = 'Failed to load video stream.';
          setError(msg);
          setLoading(false);
          onErrorRef.current?.(msg);
        }
      });
    } else if (!isHlsStream || video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = checked.url;
      video.addEventListener('loadedmetadata', handleLoadedMetadata);
      video.addEventListener('error', handleVideoError);
    } else {
      const msg = 'Your browser does not support HLS video streaming.';
      setError(msg);
      setLoading(false);
      onErrorRef.current?.(msg);
    }

    return () => {
      disposed = true;
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('error', handleVideoError);
      if (hls) {
        hls.destroy();
        hls = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [src, autoPlay]);

  return (
    <div className="relative w-full h-full bg-black flex items-center justify-center">
      {loading && !error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 z-10">
          <Loader2 className="w-12 h-12 text-[#e50914] animate-spin" />
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black z-10 px-4 text-center">
          <div className="text-white space-y-4">
            <p className="text-xl font-medium">{error}</p>
            <p className="text-gray-400 text-sm">The stream source might be offline or blocked.</p>
          </div>
        </div>
      )}

      <video
        ref={videoRef}
        poster={poster}
        className="w-full h-full object-contain"
        controls
        playsInline
      />
    </div>
  );
}
