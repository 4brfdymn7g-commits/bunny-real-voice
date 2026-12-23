import { findByProps } from "@vendetta/metro";
import { before } from "@vendetta/patcher";
import { showToast } from "@vendetta/ui/toasts";
import { getAssetIDByName } from "@vendetta/ui/assets";

const CloudUpload = findByProps("CloudUpload")?.CloudUpload;
const MessageActions = findByProps("sendMessage", "receiveMessage");
const FileSystem = findByProps("readAsStringAsync", "EncodingType");

function computeRealWaveform(bytes, durationSecs) {
    const headerOffset = Math.min(bytes.length, 4096);
    const audioData = bytes.subarray(headerOffset);
    const sampleCount = Math.min(256, Math.max(32, Math.floor(durationSecs * 4.5)));
    const blockSize = Math.max(1, Math.floor(audioData.length / sampleCount));
    const rmsList = [];
    let maxRms = 0;

    for (let i = 0; i < sampleCount; i++) {
        let sumSq = 0;
        const start = i * blockSize;
        const end = Math.min(start + blockSize, audioData.length);
        let count = 0;

        for (let j = start; j < end; j += 2) {
            const signed = audioData[j] - 128;
            sumSq += signed * signed;
            count++;
        }

        const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
        rmsList.push(rms);
        if (rms > maxRms) maxRms = rms;
    }

    const waveformBytes = new Uint8Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
        const norm = maxRms > 0 ? rmsList[i] / maxRms : 0;
        const curved = Math.pow(norm, 0.65) * 255;
        waveformBytes[i] = Math.min(255, Math.max(3, Math.round(curved)));
    }

    let bin = "";
    for (let i = 0; i < waveformBytes.length; i++) {
        bin += String.fromCharCode(waveformBytes[i]);
    }
    return btoa(bin);
}

function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        arr[i] = bin.charCodeAt(i);
    }
    return arr;
}

let unpatchUpload;
let unpatchSend;
const processedAudioMap = new Map();

export default {
    onLoad() {
        if (CloudUpload) {
            unpatchUpload = before("upload", CloudUpload.prototype, async function () {
                const item = this.item;
                if (!item || !item.mimeType?.startsWith("audio/")) return;

                try {
                    const fileUri = item.uri;
                    const size = this.preCompressionSize || item.size || 0;
                    const isOgg = item.filename?.toLowerCase().endsWith(".ogg");
                    const estimatedDuration = isOgg
                        ? Math.max(1, Number((size / 6000).toFixed(2)))
                        : Math.max(1, Number((size / 16000).toFixed(2)));

                    let waveformB64 = "";
                    if (FileSystem && fileUri) {
                        const b64 = await FileSystem.readAsStringAsync(fileUri, {
                            encoding: FileSystem.EncodingType.Base64
                        });
                        const bytes = base64ToUint8Array(b64);
                        waveformB64 = computeRealWaveform(bytes, estimatedDuration);
                    }

                    this.filename = "voice-message.ogg";
                    if (item) item.filename = "voice-message.ogg";

                    processedAudioMap.set("lastVoice", {
                        duration_secs: estimatedDuration,
                        waveform: waveformB64
                    });

                    showToast("تم تحليل الترددات الحقيقية للفويس", getAssetIDByName("ic_mic"));
                } catch (e) {
                    console.error("[RealVoice] Error:", e);
                }
            });
        }

        if (MessageActions) {
            unpatchSend = before("sendMessage", MessageActions, (args) => {
                const [, message] = args;
                const voiceMeta = processedAudioMap.get("lastVoice");

                if (voiceMeta && message?.attachments?.length > 0) {
                    const att = message.attachments[0];
                    if (att.filename === "voice-message.ogg" || att.uploaded_filename?.includes("voice-message")) {
                        message.flags = (message.flags || 0) | 8192;
                        att.duration_secs = voiceMeta.duration_secs;
                        att.waveform = voiceMeta.waveform;
                        processedAudioMap.delete("lastVoice");
                    }
                }
            });
        }
    },

    onUnload() {
        unpatchUpload?.();
        unpatchSend?.();
        processedAudioMap.clear();
    }
};
