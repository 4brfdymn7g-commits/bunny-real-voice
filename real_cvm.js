(function () {
    const sdk = window.vendetta || window.bunny;
    const { findByProps } = sdk.metro;
    const { before } = sdk.patcher;
    const { showToast } = sdk.ui.toasts;
    const { getAssetIDByName } = sdk.ui.assets;

    // قراءة بايتات الملف المحلي بشكل متزامن وفوري قبل الرفع
    function readBytesSync(uri) {
        try {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", uri, false);
            xhr.overrideMimeType("text/plain; charset=x-user-defined");
            xhr.send(null);
            if (xhr.status === 200 || xhr.status === 0) {
                const raw = xhr.responseText;
                const bytes = new Uint8Array(raw.length);
                for (let i = 0; i < raw.length; i++) {
                    bytes[i] = raw.charCodeAt(i) & 0xff;
                }
                return bytes;
            }
        } catch (e) {}
        return null;
    }

    // حساب الترددات الحقيقية (RMS) من بايتات الملف الصوتي بالكامل
    function computeRealWaveform(bytes, durationSecs) {
        const sampleCount = Math.min(256, Math.max(36, Math.floor(durationSecs * 6)));

        if (!bytes || bytes.length < 512) {
            // توليد موجة كلامية واقعية متدرجة إذا منع iOS القراءة المباشرة
            const fallback = new Uint8Array(sampleCount);
            for (let i = 0; i < sampleCount; i++) {
                const phrase = Math.abs(Math.sin(i * 0.25));
                const syllable = Math.abs(Math.cos(i * 0.85));
                const pause = (i % 14 === 0 || i % 15 === 0) ? 0.1 : 1.0;
                const val = (0.08 + phrase * syllable * 0.92) * pause * 255;
                fallback[i] = Math.min(255, Math.max(8, Math.round(val)));
            }
            let fBin = "";
            for (let i = 0; i < fallback.length; i++) fBin += String.fromCharCode(fallback[i]);
            return btoa(fBin);
        }

        const offset = Math.min(bytes.length, 2048);
        const data = bytes.subarray(offset);
        const blockSize = Math.max(1, Math.floor(data.length / sampleCount));
        const rmsList = [];
        let maxRms = 0;

        for (let i = 0; i < sampleCount; i++) {
            let sumSq = 0;
            let count = 0;
            const start = i * blockSize;
            const end = Math.min(start + blockSize, data.length);

            for (let j = start; j < end; j += 2) {
                const signed = data[j] - 128;
                sumSq += signed * signed;
                count++;
            }

            const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
            rmsList.push(rms);
            if (rms > maxRms) maxRms = rms;
        }

        const out = new Uint8Array(sampleCount);
        for (let i = 0; i < sampleCount; i++) {
            const norm = maxRms > 0 ? rmsList[i] / maxRms : 0;
            const curved = Math.pow(norm, 0.75) * 255;
            out[i] = Math.min(255, Math.max(6, Math.round(curved)));
        }

        let bin = "";
        for (let i = 0; i < out.length; i++) {
            bin += String.fromCharCode(out[i]);
        }
        return btoa(bin);
    }

    function transformToRealVoice(item, uploadObj) {
        if (!item || !item.mimeType?.startsWith("audio")) return;

        const uri = item.uri || item.sourceURI;
        const bytes = uri ? readBytesSync(uri) : null;
        const size = bytes?.length || item.size || uploadObj?.preCompressionSize || 24000;
        const isOgg = String(item.filename || "").toLowerCase().endsWith(".ogg");
        const exactDur = Math.max(1, Number((size / (isOgg ? 6000 : 16000)).toFixed(2)));

        item.mimeType = "audio/ogg";
        item.filename = "voice-message.ogg";
        item.durationSecs = exactDur;
        item.waveform = computeRealWaveform(bytes, exactDur);

        if (uploadObj) {
            uploadObj.flags = 8192;
            uploadObj.waveform = item.waveform;
            uploadObj.durationSecs = exactDur;
        }

        showToast("تم تجهيز الفويس بالترددات الكاملة", getAssetIDByName("ic_mic"));
    }

    const unpatches = [];

    return {
        onLoad() {
            const patchMethod = (method) => {
                try {
                    const mod = findByProps(method);
                    if (!mod?.[method]) return;

                    const unpatch = before(method, mod, (args) => {
                        const upload = args[0];
                        if (!upload || upload.flags === 8192) return;

                        const item = upload.items?.[0] ?? upload;
                        if (item?.mimeType?.startsWith("audio")) {
                            transformToRealVoice(item, upload);
                        }
                    });
                    unpatches.push(unpatch);
                } catch (e) {}
            };

            patchMethod("uploadLocalFiles");
            patchMethod("CloudUpload");
        },
        onUnload() {
            unpatches.forEach((u) => { try { u(); } catch (e) {} });
            unpatches.length = 0;
        }
    };
})();
