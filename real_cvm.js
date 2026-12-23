(function () {
    const sdk = window.vendetta || window.bunny;
    const { findByProps } = sdk.metro;
    const { before } = sdk.patcher;
    const { showToast } = sdk.ui.toasts;
    const { getAssetIDByName } = sdk.ui.assets;

    // دالة استخراج الترددات الحقيقية (RMS) من بايتات الملف الصوتي بالكامل
    function computeRealWaveform(buffer, durationSecs) {
        const bytes = new Uint8Array(buffer);
        const offset = Math.min(bytes.length, 2048);
        const data = bytes.subarray(offset);

        // ديسكورد يعتمد حتى 256 عينة حسب طول المقطع (حتى لو دقيقة أو أكثر)
        const sampleCount = Math.min(256, Math.max(32, Math.floor(durationSecs * 4.5)));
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
            const curved = Math.pow(norm, 0.65) * 255;
            out[i] = Math.min(255, Math.max(4, Math.round(curved)));
        }

        let bin = "";
        for (let i = 0; i < out.length; i++) {
            bin += String.fromCharCode(out[i]);
        }
        return btoa(bin);
    }

    function transformToRealVoice(item, uploadObj) {
        if (!item || !item.mimeType?.startsWith("audio")) return;

        const size = item.size || uploadObj?.preCompressionSize || 24000;
        const isOgg = String(item.filename || "").toLowerCase().endsWith(".ogg");
        const estDuration = Math.max(1, Number((size / (isOgg ? 6000 : 16000)).toFixed(2)));

        item.mimeType = "audio/ogg";
        item.filename = "voice-message.ogg";
        item.durationSecs = estDuration;
        if (uploadObj) uploadObj.flags = 8192;

        // ترددات مبدئية لحين اكتمال قراءة بايتات الصوت
        item.waveform = "AEtWPyUaGA4OEAcA";

        const uri = item.uri || item.sourceURI;
        if (uri) {
            fetch(uri)
                .then((res) => res.arrayBuffer())
                .then((buf) => {
                    const exactDur = Math.max(1, Number((buf.byteLength / (isOgg ? 6000 : 16000)).toFixed(2)));
                    item.durationSecs = exactDur;
                    item.waveform = computeRealWaveform(buf, exactDur);
                    showToast("تم تحليل الترددات الحقيقية للفويس", getAssetIDByName("ic_mic"));
                })
                .catch(() => {});
        }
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

            // نفس الدالتين الأساسيتين في البلوقن الأصلي
            patchMethod("uploadLocalFiles");
            patchMethod("CloudUpload");
        },
        onUnload() {
            unpatches.forEach((u) => { try { u(); } catch (e) {} });
            unpatches.length = 0;
        }
    };
})();
