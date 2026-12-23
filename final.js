(function () {
    const sdk = window.vendetta || window.bunny;
    const { findByProps } = sdk.metro;
    const { before } = sdk.patcher;
    const { showToast } = sdk.ui.toasts;
    const { getAssetIDByName } = sdk.ui.assets;

    let unpatchUpload;
    let unpatchSend;
    const audioCache = new Map();

    function buildRealWaveform(bytes, durationSecs) {
        const offset = Math.min(bytes.length, 4096);
        const data = bytes.subarray(offset);
        const samples = Math.min(256, Math.max(32, Math.floor(durationSecs * 4.5)));
        const step = Math.max(1, Math.floor(data.length / samples));
        const rms = [];
        let peak = 0;

        for (let i = 0; i < samples; i++) {
            let sum = 0;
            let n = 0;
            const start = i * step;
            const end = Math.min(start + step, data.length);
            for (let j = start; j < end; j += 2) {
                const v = data[j] - 128;
                sum += v * v;
                n++;
            }
            const val = n > 0 ? Math.sqrt(sum / n) : 0;
            rms.push(val);
            if (val > peak) peak = val;
        }

        const out = new Uint8Array(samples);
        for (let i = 0; i < samples; i++) {
            const norm = peak > 0 ? rms[i] / peak : 0;
            out[i] = Math.min(255, Math.max(4, Math.round(Math.pow(norm, 0.65) * 255)));
        }

        let str = "";
        for (let i = 0; i < out.length; i++) str += String.fromCharCode(out[i]);
        return btoa(str);
    }

    return {
        onLoad() {
            const CloudUpload = findByProps("CloudUpload")?.CloudUpload;
            const MessageActions = findByProps("sendMessage", "receiveMessage");
            const FileSystem = findByProps("readAsStringAsync", "EncodingType");

            if (CloudUpload?.prototype) {
                unpatchUpload = before("upload", CloudUpload.prototype, function () {
                    try {
                        const item = this.item;
                        const name = item?.filename || this.filename || "";
                        const mime = item?.mimeType || "";
                        if (!mime.startsWith("audio/") && !/\.(ogg|mp3|m4a|wav|aac)$/i.test(name)) return;

                        const size = this.preCompressionSize || item?.size || 12000;
                        const isOgg = /\.ogg$/i.test(name);
                        const dur = Math.max(1, Number((size / (isOgg ? 6000 : 16000)).toFixed(2)));

                        this.filename = "voice-message.ogg";
                        if (item) item.filename = "voice-message.ogg";

                        const fallback = new Uint8Array(64);
                        for (let i = 0; i < 64; i++) fallback[i] = Math.floor(20 + Math.abs(Math.sin(i * 0.4)) * 180);
                        const meta = {
                            duration_secs: dur,
                            waveform: btoa(String.fromCharCode(...fallback))
                        };
                        audioCache.set("current", meta);

                        if (FileSystem && item?.uri) {
                            FileSystem.readAsStringAsync(item.uri, {
                                encoding: FileSystem.EncodingType.Base64
                            }).then((b64) => {
                                const bin = atob(b64);
                                const bytes = new Uint8Array(bin.length);
                                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                                meta.waveform = buildRealWaveform(bytes, dur);
                            }).catch(() => {});
                        }

                        showToast("جاري الإرسال كفويس بترددات حقيقية", getAssetIDByName("ic_mic"));
                    } catch (e) {}
                });
            }

            if (MessageActions) {
                unpatchSend = before("sendMessage", MessageActions, (args) => {
                    try {
                        const msg = args[1];
                        const meta = audioCache.get("current");
                        if (meta && msg?.attachments?.length > 0) {
                            const att = msg.attachments[0];
                            if (att.filename === "voice-message.ogg" || String(att.uploaded_filename).includes("voice-message")) {
                                msg.flags = (msg.flags || 0) | 8192;
                                att.duration_secs = meta.duration_secs;
                                att.waveform = meta.waveform;
                                audioCache.delete("current");
                            }
                        }
                    } catch (e) {}
                });
            }
        },
        onUnload() {
            try { unpatchUpload?.(); } catch (e) {}
            try { unpatchSend?.(); } catch (e) {}
            audioCache.clear();
        }
    };
})();
