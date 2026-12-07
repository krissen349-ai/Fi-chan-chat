import React, { useState, useEffect, useRef, useCallback } from 'react';
import io from 'socket.io-client';
import './App.css';
import appLogo from './FI-chan-chat.png';
import Gifts from './Gifts'; 
import GameModal from './GameModal';
import GamesLobby from './GamesLobby';
import { deleteToken, getToken, onMessage } from "firebase/messaging";
import { set, get, del } from 'idb-keyval';

import { messagingPromise } from "./firebase";
import { auth, db } from './firebase';
import { compressProfilePhoto } from './profilePhoto';
import { persistProfile } from './profilePersistence';
import { 
  createUserWithEmailAndPassword, 
  signInWithEmailAndPassword, 
  updateProfile, 
  onAuthStateChanged,
  signOut 
} from 'firebase/auth';
import { 
  collection, 
  addDoc, 
  query, 
  orderBy, 
  onSnapshot, 
  getDocs, 
  where, 
  deleteDoc, 
  doc,     
  setDoc,
  getDoc,
  writeBatch,
  updateDoc,
  arrayUnion,
} from 'firebase/firestore';

const LineIcon = ({ name, size = 19 }) => {
  const paths = {
    bot: <><rect x="4" y="6" width="16" height="13" rx="3" /><path d="M12 2v4M8 12h.01M16 12h.01M8 16h8" /><path d="M2 11h2M20 11h2" /></>,
    paperclip: <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.82-2.83l8.48-8.48" />,
    gamepad: <><path d="M6 9h12a5 5 0 0 1 4.8 6.4l-1.1 3.7a2.5 2.5 0 0 1-4.2.9L15 18H9l-2.5 2a2.5 2.5 0 0 1-4.2-.9l-1.1-3.7A5 5 0 0 1 6 9Z" /><path d="M8 12v4M6 14h4M17 13h.01M19 16h.01" /></>,
    mic: <><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3M8 22h8" /></>,
    send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>
  };

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
};

const EMOJIS = [
  "😀","😃","😄","😁","😆","😅","😂","🤣","😊","😇","🙂","🙃","😉","😌","😍","🥰","😘","😗","😙","😚","😋","😛","😝","😜","🤪","🤨","🧐","🤓","😎","🤩","🥳","😏","😒","😞","😔","😟","😕","🙁","☹️","😣","😖","😫","😩","🥺","😢","😭","😤","😠","😡","🤬","🤯","😳","🥵","🥶","😱","😨","😰","😥","😓","🤗","🤔","🤭","🤫","🤥","😶","😐","😑","😬","🙄","😯","😦","😧","😮","😲","🥱","😴","🤤","😪","😵","🤐","🥴","🤢","🤮","🤧","😷","🤒","🤕","🤑","🤠","😈","👿","👹","👺","🤡","💩","👻","💀","☠️","👽","👾","🤖","😺","😸","😹","😻","😼","😽","🙀","😿","😾","👋","👍","👎","👊","✌️","👌","🤝","🙏","💪","🔥","✨","💖","❤️","🎉","🎈"
];

const ChatInputBox = React.memo(({
  actionsRef,
  activeChat,
  editMsg,
  externalDraft,
  isRecording,
  recordingTime,
  replyToMsg,
  showEmojiPicker,
  externalInputRef
}) => {
  const [text, setText] = useState('');
  const [hasText, setHasText] = useState(false);
  const localInputRef = useRef(null);
  const inputRef = externalInputRef || localInputRef;

  const resizeTextarea = useCallback(() => {
    if (!inputRef.current) return;
    inputRef.current.style.height = 'auto';
    inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 110)}px`;
  }, [inputRef]);

  useEffect(() => {
    setText(externalDraft.value);
    setHasText(Boolean(externalDraft.value.trim()));
    actionsRef.current.rememberDraft(externalDraft.value);
    requestAnimationFrame(resizeTextarea);
  }, [actionsRef, externalDraft.revision, externalDraft.value, resizeTextarea]);

  useEffect(() => {
    if (!editMsg) return;
    const editText = editMsg.text || '';
    setText(editText);
    setHasText(Boolean(editText.trim()));
    actionsRef.current.rememberDraft(editText);
    requestAnimationFrame(() => {
      resizeTextarea();
      inputRef.current?.focus();
    });
  }, [actionsRef, editMsg, inputRef, resizeTextarea]);

  useEffect(() => {
    setText('');
    setHasText(false);
    actionsRef.current.rememberDraft('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
  }, [actionsRef, activeChat?.id, inputRef]);

  const handleChange = (event) => {
    const value = event.target.value;
    setText(value);
    setHasText(Boolean(value.trim()));
    actionsRef.current.rememberDraft(value);
    resizeTextarea();
    actionsRef.current.handleTypingInput(value);
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!text.trim()) return;
    const submittedText = text;
    setText('');
    setHasText(false);
    actionsRef.current.rememberDraft('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
    actionsRef.current.sendMessage(submittedText);
  };

  const mentionAi = () => {
    const nextText = text.trimStart().toLowerCase().startsWith('@ai')
      ? text
      : `@ai ${text}`;
    setText(nextText);
    setHasText(Boolean(nextText.trim()));
    actionsRef.current.rememberDraft(nextText);
    actionsRef.current.handleTypingInput(nextText);
    requestAnimationFrame(resizeTextarea);
    inputRef.current?.focus();
  };

  return (
    <div className="chat-footer-wrapper">
      {replyToMsg && (
        <div className="faded-action-preview-bar">
          <div className="preview-content">
            <span>Replying to <b>@{replyToMsg.senderName}</b></span>
            <p>{replyToMsg.text || "📷 Attachment"}</p>
          </div>
          <button type="button" className="close-preview-btn" onClick={() => actionsRef.current.cancelReply()}>✕</button>
        </div>
      )}

      {editMsg && (
        <div className="faded-action-preview-bar edit-mode-strip">
          <div className="preview-content">
            <span>Editing Message Mode</span>
            <p>{editMsg.text}</p>
          </div>
          <button type="button" className="close-preview-btn" onClick={() => actionsRef.current.cancelEdit()}>✕</button>
        </div>
      )}

      {showEmojiPicker && (
        <div className="emoji-picker-panel animate-fade">
          <div className="emoji-picker-header">
            <span>Select Emoji ✨</span>
            <button type="button" className="emoji-picker-close" onClick={() => actionsRef.current.closeEmojiPicker()}>✕</button>
          </div>
          <div className="emoji-grid">
            {EMOJIS.map(emoji => (
              <span
                key={emoji}
                className="emoji-picker-item"
                onClick={() => actionsRef.current.selectEmoji(emoji)}
              >
                {emoji}
              </span>
            ))}
          </div>
        </div>
      )}

      {isRecording ? (
        <div className="voice-recording-panel animate-fade">
          <div className="voice-visualizer">
            <span className="recording-dot"></span>
            <div className="bouncing-bars">
              <span className="bar"></span>
              <span className="bar"></span>
              <span className="bar"></span>
              <span className="bar"></span>
              <span className="bar"></span>
              <span className="bar"></span>
            </div>
            <span className="recording-timer">{actionsRef.current.formatRecordingTime(recordingTime)}</span>
          </div>
          <div className="voice-controls">
            <button type="button" className="voice-cancel-btn" onClick={() => actionsRef.current.cancelRecording()}>
              🗑️ Cancel
            </button>
            <button type="button" className="voice-send-btn" onClick={() => actionsRef.current.stopRecording()}>
              🚀 Send Voice
            </button>
          </div>
        </div>
      ) : (
        <form className={`chat-input-bar ${hasText ? 'has-text' : ''}`} onSubmit={handleSubmit}>
          <button
            type="button"
            className="chat-action-btn ai-action-btn"
            onClick={mentionAi}
            title="Mention AI"
            aria-label="Mention AI"
          >
            <LineIcon name="bot" />
          </button>

          <label htmlFor="image-input" className="chat-action-btn hide-on-mobile-type" title="Attach File" aria-label="Attach File">
            <LineIcon name="paperclip" />
          </label>
          <input
            type="file"
            accept="*/*"
            multiple
            onChange={(event) => actionsRef.current.fileUpload(event)}
            style={{ display: 'none' }}
            id="image-input"
          />

          <button
            type="button"
            className="chat-action-btn hide-on-mobile-type"
            onClick={() => actionsRef.current.startGame()}
            title="Play Game"
            aria-label="Play Game"
          >
            <LineIcon name="gamepad" />
          </button>

          <button
            type="button"
            className="chat-action-btn hide-on-mobile-type"
            onClick={() => actionsRef.current.startRecording()}
            title="Record Voice Message"
            aria-label="Record Voice Message"
          >
            <LineIcon name="mic" />
          </button>

          <textarea
            ref={inputRef}
            rows={1}
            className="chat-auto-textarea"
            placeholder={editMsg ? "Edit message..." : "Write message..."}
            value={text}
            onChange={handleChange}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && window.innerWidth > 768) {
                event.preventDefault();
                handleSubmit(event);
              }
            }}
          />

          <button
            type="submit"
            className="send-rocket-btn"
            title={editMsg ? 'Save message' : 'Send message'}
            aria-label={editMsg ? 'Save message' : 'Send message'}
          >
            {editMsg ? "✓" : <LineIcon name="send" size={18} />}
          </button>
        </form>
      )}
    </div>
  );
});

const getBackendBaseUrl = () => {
  const configured = process.env.REACT_APP_BACKEND_URL?.trim();
  const browserHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocalBrowser = browserHost === 'localhost' || browserHost === '127.0.0.1';
  const isConfiguredLocalUrl = configured && (configured.includes('localhost') || configured.includes('127.0.0.1'));

  if (configured && (!isConfiguredLocalUrl || isLocalBrowser)) {
    return configured.replace(/\/$/, '');
  }

  if (typeof window !== 'undefined' && isLocalBrowser) {
    return 'http://localhost:5000';
  }

  if (typeof window !== 'undefined' && window.location.port === '3000') {
    return `${window.location.protocol}//${browserHost}:5000`;
  }

  return 'https://fi-chan-chat.onrender.com';
};

const getSocketBaseUrl = () => {
  const configured = process.env.REACT_APP_SOCKET_URL?.trim();
  const browserHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocalBrowser = browserHost === 'localhost' || browserHost === '127.0.0.1';
  const isConfiguredLocalUrl = configured && (configured.includes('localhost') || configured.includes('127.0.0.1'));
  if (configured && (!isConfiguredLocalUrl || isLocalBrowser)) {
    return configured.replace(/\/$/, '');
  }
  return getBackendBaseUrl();
};

const socket = io(getSocketBaseUrl(), {
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  autoConnect: true
});

const FIRESTORE_UPLOAD_PREFIX = 'fi-upload:';
const GROUP_UPLOAD_PREFIX = 'fi-group-file:';
const PRIVATE_UPLOAD_PREFIX = 'fi-private-file:';
const UPLOAD_CHUNK_BYTES = 525000;
const UPLOAD_CHUNKS_PER_BATCH = 10;
const PRIVATE_CHAT_FILE_MAX_BYTES = 20 * 1024 * 1024;
const GROUP_CHAT_FILE_MAX_BYTES = 15 * 1024 * 1024;
const PRIVATE_CHAT_FILE_MAX_CHUNKS = Math.ceil(PRIVATE_CHAT_FILE_MAX_BYTES / UPLOAD_CHUNK_BYTES);
const uploadedFileUrlCache = new Map();
const groupFileChunkCache = new Map();
const groupFileChunkWaiters = new Map();
const privateFileChunkCache = new Map();
const privateFileChunkWaiters = new Map();

const cacheGroupFileChunk = ({ fileId, chunkIndex, chunkCount, data }) => {
  if (typeof fileId !== 'string' || !Number.isInteger(chunkIndex)
    || !Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > 30
    || chunkIndex < 0 || chunkIndex >= chunkCount || typeof data !== 'string' || data.length > 700000) return;

  let cached = groupFileChunkCache.get(fileId);
  if (!cached || cached.chunkCount !== chunkCount) {
    cached = { chunkCount, chunks: Array(chunkCount) };
    groupFileChunkCache.set(fileId, cached);
  }
  cached.chunks[chunkIndex] = data;
  const waiter = groupFileChunkWaiters.get(fileId);
  if (waiter && cached.chunks.every(Boolean)) {
    groupFileChunkWaiters.delete(fileId);
    waiter.resolve(cached.chunks);
  }
};

socket.on('group_file_chunk', cacheGroupFileChunk);

const cachePrivateFileChunk = ({ fileId, chunkIndex, chunkCount, data }) => {
  if (typeof fileId !== 'string' || !Number.isInteger(chunkIndex)
    || !Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > PRIVATE_CHAT_FILE_MAX_CHUNKS
    || chunkIndex < 0 || chunkIndex >= chunkCount || typeof data !== 'string' || data.length > 700000) return;

  let cached = privateFileChunkCache.get(fileId);
  if (!cached || cached.chunkCount !== chunkCount) {
    cached = { chunkCount, chunks: Array(chunkCount) };
    privateFileChunkCache.set(fileId, cached);
  }
  cached.chunks[chunkIndex] = data;
  const waiter = privateFileChunkWaiters.get(fileId);
  if (waiter && cached.chunks.every(Boolean)) {
    privateFileChunkWaiters.delete(fileId);
    waiter.resolve(cached.chunks);
  }
};

socket.on('private_file_chunk', cachePrivateFileChunk);

const emitSocketAcknowledgement = (eventName, data) => new Promise((resolve, reject) => {
  socket.timeout(15000).emit(eventName, data, (timeoutError, response) => {
    if (timeoutError) {
      reject(new Error('File transfer timed out. Check your connection and try again.'));
    } else if (!response?.ok) {
      reject(new Error(response?.error || 'The file could not be transferred.'));
    } else {
      resolve(response);
    }
  });
});

const ensurePrivateChatJoined = chatId => new Promise((resolve, reject) => {
  socket.timeout(5000).emit('join_chat', chatId, (timeoutError, response) => {
    if (timeoutError) {
      reject(new Error('Could not connect to this private chat. Reconnect and try again.'));
    } else if (!response?.ok) {
      reject(new Error(response?.error || 'Could not join this private chat.'));
    } else {
      resolve(response);
    }
  });
});

const emitPrivateChatAcknowledgement = (eventName, data) => new Promise((resolve, reject) => {
  socket.timeout(5000).emit(eventName, data, (timeoutError, response) => {
    if (timeoutError) {
      reject(new Error('Private chat did not acknowledge the update. Reconnect and try again.'));
    } else if (!response?.ok) {
      reject(new Error(response?.error || 'Private chat rejected the update.'));
    } else {
      resolve(response);
    }
  });
});

const getGroupFileChunks = (fileId, chunkCount) => {
  const cached = groupFileChunkCache.get(fileId);
  if (cached?.chunkCount === chunkCount && cached.chunks.every(Boolean)) {
    return Promise.resolve(cached.chunks);
  }

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      groupFileChunkWaiters.delete(fileId);
      reject(new Error('This group file is no longer available. Ask the sender to share it again.'));
    }, 15000);
    groupFileChunkWaiters.set(fileId, {
      resolve: chunks => {
        window.clearTimeout(timer);
        resolve(chunks);
      }
    });
    socket.emit('group_file_download', { fileId });
  });
};

const getPrivateFileChunks = (chatId, fileId, chunkCount) => {
  const cached = privateFileChunkCache.get(fileId);
  if (cached?.chunkCount === chunkCount && cached.chunks.every(Boolean)) {
    return Promise.resolve(cached.chunks);
  }

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      privateFileChunkWaiters.delete(fileId);
      reject(new Error('This private chat file is no longer available. Ask the sender to share it again.'));
    }, 15000);
    privateFileChunkWaiters.set(fileId, {
      resolve: chunks => {
        window.clearTimeout(timer);
        resolve(chunks);
      }
    });
    ensurePrivateChatJoined(chatId).then(() => {
      socket.emit('private_file_download', { chatId, fileId });
    }).catch(error => {
      window.clearTimeout(timer);
      privateFileChunkWaiters.delete(fileId);
      reject(error);
    });
  });
};

const getUploadErrorMessage = (error) => {
  if (error?.code === 'permission-denied') {
    return 'Firebase denied this upload. Sign in again and confirm you own this profile or are a participant in the private chat.';
  }
  if (error?.code === 'unauthenticated' || error?.code === 'auth/user-token-expired') {
    return 'Your sign-in has expired. Sign in again and retry the upload.';
  }
  if (error?.code === 'not-found') {
    return 'Firestore could not find this database or document. Confirm Cloud Firestore is enabled for the app project and reload the site.';
  }
  if (error?.code === 'unavailable') {
    return 'Firestore is temporarily offline. Check your connection and try again.';
  }
  return error?.message || 'The file could not be uploaded.';
};

const getUploadedFileObjectUrl = async (fileUrl) => {
  if (fileUrl.startsWith(GROUP_UPLOAD_PREFIX)) {
    const [, fileId, count, encodedContentType] = fileUrl.split(':');
    const chunkCount = Number(count);
    if (!/^[0-9a-f-]{36}$/i.test(fileId) || !Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > 30) {
      throw new Error('This group file link is invalid.');
    }
    if (uploadedFileUrlCache.has(fileUrl)) return uploadedFileUrlCache.get(fileUrl);
    const chunks = await getGroupFileChunks(fileId, chunkCount);
    const bytes = decodeBase64Chunks(chunks);
    const contentType = decodeURIComponent(encodedContentType || 'application/octet-stream');
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: contentType }));
    uploadedFileUrlCache.set(fileUrl, objectUrl);
    return objectUrl;
  }

  if (fileUrl.startsWith(PRIVATE_UPLOAD_PREFIX)) {
    const [, chatId, fileId, count, encodedContentType] = fileUrl.split(':');
    const chunkCount = Number(count);
    if (!chatId || chatId.split('--').length !== 2
      || !/^[0-9a-f-]{36}$/i.test(fileId)
      || !Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > PRIVATE_CHAT_FILE_MAX_CHUNKS) {
      throw new Error('This private file link is invalid.');
    }
    if (uploadedFileUrlCache.has(fileUrl)) return uploadedFileUrlCache.get(fileUrl);
    const chunks = await getPrivateFileChunks(chatId, fileId, chunkCount);
    const bytes = decodeBase64Chunks(chunks);
    const contentType = decodeURIComponent(encodedContentType || 'application/octet-stream');
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: contentType }));
    uploadedFileUrlCache.set(fileUrl, objectUrl);
    return objectUrl;
  }

  const fileId = fileUrl.slice(FIRESTORE_UPLOAD_PREFIX.length);
  const [chatId, uploadId, count] = fileId.split(':');
  if (uploadId && chatId && count) {
    const chunkCount = Number(count);
    if (!/^[0-9a-f-]{36}$/i.test(uploadId) || !Number.isInteger(chunkCount)
      || chunkCount < 1 || chunkCount > PRIVATE_CHAT_FILE_MAX_CHUNKS) {
      throw new Error('This shared file link is invalid.');
    }
    const cacheKey = `${chatId}:${uploadId}`;
    if (uploadedFileUrlCache.has(cacheKey)) return uploadedFileUrlCache.get(cacheKey);

    const snapshots = await Promise.all(
      Array.from({ length: chunkCount }, (_, index) => getDoc(doc(
        db, 'private_chats', chatId, 'messages', `fi-file-${uploadId}-${index}`
      )))
    );
    if (snapshots.some(snapshot => !snapshot.exists())) {
      throw new Error('This file is incomplete. Ask the sender to upload it again.');
    }
    const firstChunk = snapshots[0].data();
    const chunks = snapshots.map(snapshot => snapshot.data().data);
    const bytes = decodeBase64Chunks(chunks);
    if (bytes.length !== firstChunk.size) throw new Error('This file is incomplete. Ask the sender to upload it again.');
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: firstChunk.contentType || 'application/octet-stream' }));
    uploadedFileUrlCache.set(cacheKey, objectUrl);
    return objectUrl;
  }

  throw new Error('This shared file link is invalid.');
};

const decodeBase64Chunks = (chunks) => {
  const binaryChunks = chunks.map(chunk => atob(chunk));
  const totalLength = binaryChunks.reduce((total, chunk) => total + chunk.length, 0);
  const bytes = new Uint8Array(totalLength);
  let byteOffset = 0;
  binaryChunks.forEach(binary => {
    for (let offset = 0; offset < binary.length; offset += 1) {
      bytes[byteOffset] = binary.charCodeAt(offset);
      byteOffset += 1;
    }
  });
  return bytes;
};

const uploadFile = async (file, kind, chatId = null) => {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in before uploading files.');
  if (!['chat', 'profile'].includes(kind)) throw new Error('Invalid upload type.');
  const isPrivateChat = kind === 'chat' && typeof chatId === 'string' && chatId.includes('--');
  const maxBytes = kind === 'profile'
    ? 10 * 1024 * 1024
    : isPrivateChat ? PRIVATE_CHAT_FILE_MAX_BYTES : GROUP_CHAT_FILE_MAX_BYTES;
  if (!file.size) throw new Error('Empty files cannot be uploaded.');
  if (file.size > maxBytes) {
    const message = kind === 'profile'
      ? 'Profile photos must be 10 MB or smaller.'
      : isPrivateChat ? 'Private chat files must be 20 MB or smaller.' : 'Group chat files must be 15 MB or smaller.';
    throw new Error(message);
  }

  if (kind === 'profile') {
    if (file.type && !file.type.startsWith('image/')) {
      throw new Error('Profile photos must be image files.');
    }
    const photoDataUrl = await compressProfilePhoto(file);
    return photoDataUrl;
  }

  if (kind === 'chat' && (typeof chatId !== 'string' || !chatId)) {
    throw new Error('Select a chat before attaching a file.');
  }
  const fileId = crypto.randomUUID();
  const chunkCount = Math.ceil(file.size / UPLOAD_CHUNK_BYTES);
  if (!chatId.includes('--')) {
    await emitSocketAcknowledgement('group_file_start', {
      fileId,
      chatId,
      chunkCount,
      size: file.size,
      contentType: file.type || 'application/octet-stream'
    });
    try {
      for (let index = 0; index < chunkCount; index += 1) {
        const byteStart = index * UPLOAD_CHUNK_BYTES;
        const fileChunk = new Uint8Array(await file.slice(byteStart, byteStart + UPLOAD_CHUNK_BYTES).arrayBuffer());
        let binaryChunk = '';
        for (let offset = 0; offset < fileChunk.length; offset += 32768) {
          binaryChunk += String.fromCharCode(...fileChunk.subarray(offset, Math.min(offset + 32768, fileChunk.length)));
        }
        const data = btoa(binaryChunk);
        cacheGroupFileChunk({ fileId, chunkIndex: index, chunkCount, data });
        await emitSocketAcknowledgement('group_file_chunk', { fileId, chunkIndex: index, data });
      }
      await emitSocketAcknowledgement('group_file_finish', { fileId });
    } catch (error) {
      socket.emit('group_file_cancel', { fileId });
      throw error;
    }
    return `${GROUP_UPLOAD_PREFIX}${fileId}:${chunkCount}:${encodeURIComponent(file.type || 'application/octet-stream')}`;
  }

  const messagesRef = collection(db, 'private_chats', chatId, 'messages');
  const safeName = Array.from(file.name || 'upload', character => {
    const codePoint = character.codePointAt(0);
    return character === '/' || character === '\\' || codePoint < 32 || (codePoint >= 127 && codePoint <= 159)
      ? '_'
      : character;
  }).join('')
    .slice(-180);
  const metadata = {
    fileName: safeName || 'upload',
    contentType: file.type || 'application/octet-stream',
    size: file.size,
    chunkCount,
    timestampRaw: Date.now(),
    _fiUploadChunk: true,
    fileId,
    ownerUid: user.uid
  };
  let committedChunks = 0;
  try {
    for (let batchStart = 0; batchStart < chunkCount; batchStart += UPLOAD_CHUNKS_PER_BATCH) {
      const batch = writeBatch(db);
      const batchEnd = Math.min(batchStart + UPLOAD_CHUNKS_PER_BATCH, chunkCount);
      for (let index = batchStart; index < batchEnd; index += 1) {
        const byteStart = index * UPLOAD_CHUNK_BYTES;
        const fileChunk = new Uint8Array(await file.slice(byteStart, byteStart + UPLOAD_CHUNK_BYTES).arrayBuffer());
        let binaryChunk = '';
        for (let offset = 0; offset < fileChunk.length; offset += 32768) {
          binaryChunk += String.fromCharCode(...fileChunk.subarray(offset, Math.min(offset + 32768, fileChunk.length)));
        }
        batch.set(doc(messagesRef, `fi-file-${fileId}-${index}`), {
          ...metadata,
          chunkIndex: index,
          data: btoa(binaryChunk)
        });
      }
      await batch.commit();
      committedChunks = batchEnd;
    }
  } catch (error) {
    for (let batchStart = 0; batchStart < committedChunks; batchStart += UPLOAD_CHUNKS_PER_BATCH) {
      const cleanupBatch = writeBatch(db);
      const batchEnd = Math.min(batchStart + UPLOAD_CHUNKS_PER_BATCH, committedChunks);
      for (let index = batchStart; index < batchEnd; index += 1) {
        cleanupBatch.delete(doc(messagesRef, `fi-file-${fileId}-${index}`));
      }
      try {
        await cleanupBatch.commit();
      } catch (cleanupError) {
        console.error('Could not clean up incomplete private file chunks:', cleanupError);
      }
    }
    throw error;
  }

  return `${FIRESTORE_UPLOAD_PREFIX}${chatId}:${fileId}:${chunkCount}`;
};

const ensureHostedImage = async (image) => {
  if (!image?.startsWith('data:image')) return image;
  const response = await fetch(image);
  const blob = await response.blob();
  const extension = blob.type.split('/')[1] || 'jpg';
  return uploadFile(
    new File([blob], `profile.${extension}`, { type: blob.type || 'image/jpeg' }),
    'profile'
  );
};

function UploadedMedia({ mediaUrl, as: Element = 'img', ...props }) {
  const [resolvedUrl, setResolvedUrl] = useState('');
  const urlProp = Element === 'a' ? 'href' : 'src';

  useEffect(() => {
    let active = true;
    if (!mediaUrl) {
      setResolvedUrl('');
      return () => { active = false; };
    }

    const resolveUrl = mediaUrl.startsWith(FIRESTORE_UPLOAD_PREFIX) || mediaUrl.startsWith(GROUP_UPLOAD_PREFIX)
      ? getUploadedFileObjectUrl(mediaUrl)
      : Promise.resolve(mediaUrl);
    resolveUrl.then(url => {
      if (active) setResolvedUrl(url);
    }).catch(error => {
      console.error('Could not load shared file:', error);
      if (active) setResolvedUrl('');
    });

    return () => { active = false; };
  }, [mediaUrl]);

  return <Element {...props} {...{ [urlProp]: resolvedUrl || undefined }} />;
}

const formatRelativeTime = (timestamp, prefix = '', compact = false) => {
  if (!timestamp) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return `${prefix}just now`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${prefix}${mins}${compact ? 'm' : 'min'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${prefix}${hrs}hr ago`;
  const days = Math.floor(hrs / 24);
  return `${prefix}${days} ${days === 1 ? 'day' : 'days'} ago`;
};

function App() {
  const [, setTimeTick] = useState(0);
  const [showWelcomeSplash, setShowWelcomeSplash] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [username, setUsername] = useState('');
  const [currentUser, setCurrentUser] = useState(null);
  const [showGiftsSection, setShowGiftsSection] = useState(false);
  const [exitToast, setExitToast] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    const interval = window.setInterval(() => setTimeTick(tick => tick + 1), 30000);
    return () => window.clearInterval(interval);
  }, []);
  
  const [pushNotificationAlert, setPushNotificationAlert] = useState(null);
  const [pendingPushAction, setPendingPushAction] = useState(null);
  const [notificationStatus, setNotificationStatus] = useState('');
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [activeTab, setActiveTab] = useState(() => localStorage.getItem('chat_active_tab') || 'rooms'); 
  const [theme, setTheme] = useState(() => localStorage.getItem('chat_theme') || 'dark');
  const [avatarSeed, setAvatarSeed] = useState('Amaya'); 
  const [customPfp, setCustomPfp] = useState(null);
  const [customPfpFile, setCustomPfpFile] = useState(null);
  const [showAvatarModal, setShowAvatarModal] = useState(false); 

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignUp, setIsSignUp] = useState(true);
  const [authLoading, setAuthLoading] = useState(true);

  const [usersList, setUsersList] = useState([]);
  const [groupsList, setGroupsList] = useState([]);
  const [allRegisteredUsers, setAllRegisteredUsers] = useState([]);
  const [myUserId, setMyUserId] = useState('');
  const [copiedUserId, setCopiedUserId] = useState(false);
  const [friendsList, setFriendsList] = useState([]);
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [searchUserIdInput, setSearchUserIdInput] = useState('');
  const [searchResultUser, setSearchResultUser] = useState(null);
  const [friendFeedback, setFriendFeedback] = useState('');
  const [friendDirectoryStatus, setFriendDirectoryStatus] = useState('');
  const [isSearchingUser, setIsSearchingUser] = useState(false);
  const registeredUsersRef = useRef(allRegisteredUsers);
  registeredUsersRef.current = allRegisteredUsers;

  useEffect(() => {
    if (!isLoggedIn || !auth.currentUser) return;

    const currentUid = auth.currentUser.uid;
    const q = query(collection(db, "users"));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const fetchedUsers = snapshot.docs.map(userDoc => userDoc.data()).filter(user => user?.uid);
      let cachedUsers = [];
      try {
        cachedUsers = JSON.parse(localStorage.getItem('chat_registered_users_cache') || '[]');
      } catch (error) {
        console.warn('Could not read registered users cache:', error);
      }
      const userMap = new Map(cachedUsers.filter(user => user?.uid).map(user => [user.uid, user]));
      fetchedUsers.forEach(user => userMap.set(user.uid, user));
      const mergedUsers = Array.from(userMap.values());
      try {
        localStorage.setItem('chat_registered_users_cache', JSON.stringify(mergedUsers));
      } catch (error) {
        console.warn('Could not cache registered users:', error);
      }
      setAllRegisteredUsers(mergedUsers.filter(user => user.uid !== currentUid));
    }, (err) => {
      console.log("Users snapshot error:", err);
      try {
        const cachedUsers = JSON.parse(localStorage.getItem('chat_registered_users_cache') || '[]');
        setAllRegisteredUsers(cachedUsers.filter(user => user.uid !== currentUid));
      } catch (error) {
        console.warn('Could not restore registered users cache:', error);
      }
    });

    return () => unsubscribe();
  }, [isLoggedIn]);

  useEffect(() => {
    if (!allRegisteredUsers.length) return;
    const profilesByUid = new Map(allRegisteredUsers.map(user => [user.uid, user]));
    setFriendsList(previous => previous.map(friend => {
      const profile = profilesByUid.get(friend.uid);
      return profile
        ? { ...friend, ...profile, userId: friend.userId, online: friend.online }
        : friend;
    }));
    setIncomingRequests(previous => previous.map(request => {
      const profile = profilesByUid.get(request.uid);
      return profile ? { ...request, ...profile, uid: request.uid } : request;
    }));
  }, [allRegisteredUsers]);

  useEffect(() => {
    if (!isLoggedIn) return;

    const unsubscribe = onSnapshot(collection(db, 'groups'), (snapshot) => {
      const savedGroups = snapshot.docs.map(groupDoc => ({ id: groupDoc.id, ...groupDoc.data() }));
      setGroupsList(previousGroups => {
        const groupMap = new Map(previousGroups.map(group => [group.id, group]));
        savedGroups.forEach(group => groupMap.set(group.id, group));
        return Array.from(groupMap.values());
      });
    }, (error) => console.error('Groups snapshot error:', error));

    return () => unsubscribe();
  }, [isLoggedIn]);

  useEffect(() => {
    if (!isLoggedIn || !auth.currentUser) return;

    const publishPresence = () => setDoc(doc(db, 'users', auth.currentUser.uid), {
      lastSeen: Date.now()
    }, { merge: true }).catch(error => console.warn('Presence update failed:', error));

    publishPresence();
    const heartbeat = window.setInterval(publishPresence, 30000);
    return () => window.clearInterval(heartbeat);
  }, [isLoggedIn]);
  
  const [activeChat, setActiveChatState] = useState(null); 
  const AI_BOT_ID = 'ai-bot';
  const AI_BOT = {
    id: AI_BOT_ID,
    name: 'Fi-chan AI',
    type: 'ai',
    pfp: '/Gemini_Generated_Image_lar8pglar8pglar8.jpg'
  };

  const [messages, setMessages] = useState({
    [AI_BOT_ID]: [{
      id: 'ai-welcome',
      senderId: AI_BOT_ID,
      senderName: AI_BOT.name,
      text: 'Hi! I am your AI assistant. Ask me anything about the app, ideas, plans, or just chat casually.',
      timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      dateFormatted: new Date().toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
      timestampRaw: Date.now(),
      seenBy: [AI_BOT_ID],
      pfp: AI_BOT.pfp,
      reactions: {}
    }]
  });
  const [externalDraft, setExternalDraft] = useState({ value: '', revision: 0 });
  
  const [typingStatus, setTypingStatus] = useState({});
  const [activeMenuMsgId, setActiveMenuMsgId] = useState(null); 
  const [replyToMsg, setReplyToMsg] = useState(null); 
  const [editMsg, setEditMsg] = useState(null); 

  const [showProfileModal, setShowProfileModal] = useState(null); 
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editUsername, setEditUsername] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editPfp, setEditPfp] = useState('');
  const [editPfpFile, setEditPfpFile] = useState(null);

  useEffect(() => {
    return () => {
      if (customPfp?.startsWith('blob:')) URL.revokeObjectURL(customPfp);
    };
  }, [customPfp]);

  useEffect(() => {
    return () => {
      if (editPfp?.startsWith('blob:')) URL.revokeObjectURL(editPfp);
    };
  }, [editPfp]);
  const [showNewGroupModal, setShowNewGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [scrollDirectionUp, setScrollDirectionUp] = useState(true);

  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

// Line 149-152 ko aisa kar dein:
  const [gameInvite, setGameInvite] = useState(null); // Pending challenge
  const [gameSession, setGameSession] = useState(null); // Active Game State
  const [showGamesLobby, setShowGamesLobby] = useState(false);
  const [isRecording, setIsRecording] = useState(false); // 👈 Uncomment Karein
  const [mediaRecorder, setMediaRecorder] = useState(null);
  const [recordingTime, setRecordingTime] = useState(0);
  const [showMicErrorModal, setShowMicErrorModal] = useState(false); 
  const [isAiThinking, setIsAiThinking] = useState(false);
  const timerRef = useRef(null);
  const messageInputRef = useRef(null);
  const composerDraftRef = useRef('');
  const composerActionsRef = useRef({});
  const rememberComposerDraft = useCallback((value) => {
    composerDraftRef.current = value;
  }, []);
  const updateComposerDraft = useCallback((valueOrUpdater) => {
    const value = typeof valueOrUpdater === 'function'
      ? valueOrUpdater(composerDraftRef.current)
      : valueOrUpdater;
    composerDraftRef.current = value;
    setExternalDraft(current => ({ value, revision: current.revision + 1 }));
  }, []);
  const pushTokenRef = useRef(null);
  const socketUserReadyRef = useRef(false);
  const serverClockOffsetRef = useRef(0);
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const activeChatRef = useRef(activeChat);
  activeChatRef.current = activeChat;
  const lastBackPressRef = useRef(0);
  const exitToastTimerRef = useRef(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handlePushActionMessage = (event) => {
      if (event.data?.type === 'PUSH_NOTIFICATION_ACTION') {
        setPendingPushAction(event.data);
      }
    };
    navigator.serviceWorker.addEventListener('message', handlePushActionMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handlePushActionMessage);
  }, []);

  const pushAlertTimerRef = useRef(null);
  const dismissPushAlert = useCallback(() => {
    if (pushAlertTimerRef.current) {
      window.clearTimeout(pushAlertTimerRef.current);
      pushAlertTimerRef.current = null;
    }
    setPushNotificationAlert(null);
  }, []);
  const triggerInAppAlert = useCallback((alertData) => {
    if (pushAlertTimerRef.current) {
      window.clearTimeout(pushAlertTimerRef.current);
    }
    setPushNotificationAlert(alertData);
    pushAlertTimerRef.current = window.setTimeout(() => {
      setPushNotificationAlert(null);
      pushAlertTimerRef.current = null;
    }, 4000);
  }, []);

  useEffect(() => () => {
    if (pushAlertTimerRef.current) {
      window.clearTimeout(pushAlertTimerRef.current);
      pushAlertTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (activeChat?.id && pushNotificationAlert?.chatId === activeChat.id) {
      dismissPushAlert();
    }
  }, [activeChat?.id, pushNotificationAlert?.chatId, dismissPushAlert]);

  const privateChatRoomRef = useRef({ chatId: null, joined: false, promise: null });
  const privateTypingTimerRef = useRef(null);
  const privateTypingChatRef = useRef(null);
  const privateTypingLastSentAtRef = useRef(0);
  const privateTypingRetryTimerRef = useRef(null);
  const privateTypingExpiryTimersRef = useRef(new Map());
  const privateSeenUpdatesRef = useRef(new Map());
  const seenUpdatePendingRef = useRef(new Set());

  const messagesEndRef = useRef(null);
  const chatContainerRef = useRef(null);
  const [viewportStyle, setViewportStyle] = useState(null);

  useEffect(() => {
    const meta = document.querySelector('meta[name="viewport"]');
    if (meta) {
      meta.setAttribute(
        'content',
        'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, interactive-widget=resizes-content'
      );
    }

    const vv = window.visualViewport;
    if (!vv) return;

    const syncViewport = () => {
      if (window.innerWidth > 768) {
        setViewportStyle(null);
        return;
      }

      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;

      setViewportStyle({
        position: 'fixed',
        top: `${vv.offsetTop}px`,
        left: '0px',
        width: `${vv.width}px`,
        height: `${vv.height}px`,
        bottom: 'auto'
      });

      if (chatContainerRef.current) {
        chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
      }
    };

    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    window.addEventListener('scroll', syncViewport, { passive: true });

    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
      window.removeEventListener('scroll', syncViewport);
    };
  }, []);

  useEffect(() => {
    const privateTypingExpiryTimers = privateTypingExpiryTimersRef.current;
    return () => {
      if (privateTypingRetryTimerRef.current) {
        window.clearTimeout(privateTypingRetryTimerRef.current);
        privateTypingRetryTimerRef.current = null;
      }
      privateTypingExpiryTimers.forEach(timer => window.clearTimeout(timer));
      privateTypingExpiryTimers.clear();
    };
  }, []);

  const AVAILABLE_SEEDS = [
    'Amaya', 'Brian', 'Chloe', 'Daniel', 'Emily', 'George', 'Heidi', 'Ian', 'Jessica', 
    'Kevin', 'Lily', 'Max','Asher', 'Sasha', 'Cody', 'Luna', 'Ryder', 'Zane', 'Hazel', 
    'Gideon', 'Xander', 'Sierra', 'Dustin', 'Kira', 'Nolan', 'Olivia', 'Tristan', 'Veda', 'Wyatt', 'Felix'
  ];

  const getAiBackendUrl = () => getBackendBaseUrl();

  const getMyId = useCallback(() => auth.currentUser?.uid || currentUser?.uid || socket.id, [currentUser]);

  const rememberPrivateSeenUpdate = useCallback((chatId, messageId, userId) => {
    if (typeof chatId !== 'string' || typeof messageId !== 'string' || typeof userId !== 'string') return;
    let chatUpdates = privateSeenUpdatesRef.current.get(chatId);
    if (!chatUpdates) {
      chatUpdates = new Map();
      privateSeenUpdatesRef.current.set(chatId, chatUpdates);
    }
    let seenBy = chatUpdates.get(messageId);
    if (!seenBy) {
      seenBy = new Set();
      chatUpdates.set(messageId, seenBy);
    }
    seenBy.add(userId);
  }, []);

  const joinPrivateChat = useCallback((chatId) => {
    if (!socket.connected) return Promise.reject(new Error('Chat server is disconnected. Reconnect and try again.'));
    if (!socketUserReadyRef.current) {
      return Promise.reject(new Error('Chat server could not verify your sign-in. Check the backend Firebase Admin setup.'));
    }

    const currentRoom = privateChatRoomRef.current;
    if (currentRoom.chatId === chatId && currentRoom.joined) return Promise.resolve({ ok: true });
    if (currentRoom.chatId === chatId && currentRoom.promise) return currentRoom.promise;

    const joiningRoom = { chatId, joined: false, promise: null };
    privateChatRoomRef.current = joiningRoom;
    joiningRoom.promise = ensurePrivateChatJoined(chatId)
      .then(response => {
        if (privateChatRoomRef.current === joiningRoom) {
          joiningRoom.joined = true;
          joiningRoom.promise = null;
        }
        return response;
      })
      .catch(error => {
        if (privateChatRoomRef.current === joiningRoom) {
          privateChatRoomRef.current = { chatId: null, joined: false, promise: null };
        }
        throw error;
      });
    return joiningRoom.promise;
  }, []);

  const updatePrivateTyping = useCallback((chatId, isTyping) => {
    if (privateTypingRetryTimerRef.current) {
      window.clearTimeout(privateTypingRetryTimerRef.current);
      privateTypingRetryTimerRef.current = null;
    }

    joinPrivateChat(chatId)
      .then(() => emitPrivateChatAcknowledgement('typing', { chatId, isTyping }))
      .catch(error => {
        console.error('Private typing update failed:', error);
        setNotificationStatus(error.message);
        if (isTyping && activeChatRef.current?.id === chatId) {
          privateTypingRetryTimerRef.current = window.setTimeout(() => {
            privateTypingRetryTimerRef.current = null;
            joinPrivateChat(chatId)
              .then(() => emitPrivateChatAcknowledgement('typing', { chatId, isTyping: true }))
              .catch(retryError => {
                console.error('Private typing retry failed:', retryError);
              });
          }, 500);
        }
      });
  }, [joinPrivateChat]);

  const stopPrivateTyping = useCallback((chatId) => {
    if (privateTypingTimerRef.current) {
      window.clearTimeout(privateTypingTimerRef.current);
      privateTypingTimerRef.current = null;
    }
    if (privateTypingChatRef.current !== chatId) return;
    privateTypingChatRef.current = null;
    privateTypingLastSentAtRef.current = 0;
    updatePrivateTyping(chatId, false);
  }, [updatePrivateTyping]);

  const registerPushToken = useCallback((token) => {
    socket.timeout(5000).emit('register_push_token', { token }, (error, result) => {
      if (error || !result?.ok) {
        setNotificationStatus(result?.error || 'Could not register this device with the notification server.');
      } else if (!result.pushEnabled) {
        setNotificationStatus('Permission is enabled, but server push credentials still need setup.');
      } else {
        setNotificationStatus('Notifications are enabled on this device.');
      }
    });
  }, []);

  const enableNotifications = useCallback(async (userInitiated = true) => {
    try {
      const disabledKey = `chat_notifications_disabled_${auth.currentUser?.uid || ''}`;
      if (userInitiated) {
        try { localStorage.removeItem(disabledKey); } catch (storageError) {
          console.warn('Could not update notification preference:', storageError);
        }
      }
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
        setNotificationStatus('Browser notifications are not supported here.');
        return;
      }

      const permission = userInitiated && Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
      if (permission !== 'granted') {
        setNotificationsEnabled(false);
        setNotificationStatus('Notifications are blocked in browser settings.');
        return;
      }

      const messaging = await messagingPromise;
      if (!messaging) {
        setNotificationStatus('Push notifications are not supported by this browser.');
        return;
      }

      const serviceWorkerRegistration = await navigator.serviceWorker.register(
        `${process.env.PUBLIC_URL || ''}/firebase-messaging-sw.js`
      );
      const token = await getToken(messaging, {
        vapidKey: 'BDlIEtQFhIRnkhFEQrkyPrZ9lyJT0tSu9PQuSYZhpKU1mff-lYLiYa2clRidpSqU51aqNjK88omNP3z7uW07fXs',
        serviceWorkerRegistration
      });
      if (!token) throw new Error('Firebase did not provide a push token.');

      pushTokenRef.current = token;
      setNotificationsEnabled(true);
      if (!socket.connected) socket.connect();
      if (socketUserReadyRef.current) registerPushToken(token);
      else setNotificationStatus('Connecting to the notification server...');
    } catch (error) {
      console.error('Notification setup failed:', error);
      setNotificationStatus(error.message || 'Could not enable notifications.');
    }
  }, [registerPushToken]);

  const disableNotifications = async () => {
    try {
      localStorage.setItem(`chat_notifications_disabled_${auth.currentUser?.uid || ''}`, 'true');
    } catch (error) {
      console.warn('Could not save notification preference:', error);
    }
    const token = pushTokenRef.current;
    if (token) {
      await new Promise(resolve => {
        socket.timeout(1500).emit('unregister_push_token', { token }, () => resolve());
      });
    }

    try {
      const messaging = await messagingPromise;
      if (messaging) await deleteToken(messaging);
      pushTokenRef.current = null;
      setNotificationsEnabled(false);
      setNotificationStatus('Notifications are disabled on this device.');
    } catch (error) {
      console.error('Could not disable notifications:', error);
      setNotificationStatus('Could not disable notifications.');
    }
  };

  useEffect(() => {
    if (!isLoggedIn || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const disabledKey = `chat_notifications_disabled_${auth.currentUser?.uid || ''}`;
    try {
      if (localStorage.getItem(disabledKey) === 'true') return;
    } catch (error) {
      console.warn('Could not read notification preference:', error);
    }
    enableNotifications(false);
  }, [isLoggedIn, enableNotifications]);

  const setActiveChat = useCallback((chatObj) => {
    const previousChat = activeChatRef.current;
    if (previousChat?.type === 'private' && previousChat.id !== chatObj?.id) {
      stopPrivateTyping(previousChat.id);
    }
    activeChatRef.current = chatObj;
    setActiveChatState(chatObj);
    if (chatObj) {
      set('chat_active_chat', chatObj).catch(err => console.error("IDB Set Error:", err));
    } else {
      del('chat_active_chat').catch(err => console.error("IDB Del Error:", err));
    }
  }, [stopPrivateTyping]);

  const hasOpenScreen = Boolean(
    showGiftsSection
    || activeChat
    || showGamesLobby
    || gameSession
    || gameInvite
    || showProfileModal
    || showNewGroupModal
    || showAvatarModal
    || showEmojiPicker
  );

  useEffect(() => {
    if (!isLoggedIn) return;
    window.history.replaceState({ fiChanBase: true }, '');
    window.history.pushState({ fiChanGuard: true }, '');
  }, [isLoggedIn]);

  useEffect(() => {
    if (!hasOpenScreen) return;
    lastBackPressRef.current = 0;
    setExitToast(false);
    if (exitToastTimerRef.current) {
      window.clearTimeout(exitToastTimerRef.current);
      exitToastTimerRef.current = null;
    }
  }, [hasOpenScreen]);

  useEffect(() => {
    if (!isLoggedIn) return;

    const closeOpenScreen = (close) => {
      lastBackPressRef.current = 0;
      setExitToast(false);
      if (exitToastTimerRef.current) {
        window.clearTimeout(exitToastTimerRef.current);
        exitToastTimerRef.current = null;
      }
      close();
      window.history.pushState({ fiChanGuard: true }, '');
    };

    const handleMobileBack = () => {
      if (showGiftsSection) {
        closeOpenScreen(() => setShowGiftsSection(false));
        return;
      }

      if (showEmojiPicker) {
        closeOpenScreen(() => setShowEmojiPicker(false));
        return;
      }
      if (showAvatarModal) {
        closeOpenScreen(() => setShowAvatarModal(false));
        return;
      }
      if (showProfileModal) {
        closeOpenScreen(() => setShowProfileModal(null));
        return;
      }
      if (showNewGroupModal) {
        closeOpenScreen(() => setShowNewGroupModal(false));
        return;
      }
      if (showGamesLobby) {
        closeOpenScreen(() => setShowGamesLobby(false));
        return;
      }
      if (gameInvite) {
        closeOpenScreen(() => setGameInvite(null));
        return;
      }
      if (gameSession) {
        socket.emit('leave_game', { gameRoomId: gameSession.gameRoomId });
        closeOpenScreen(() => setGameSession(null));
        return;
      }

      if (activeChatRef.current) {
        closeOpenScreen(() => setActiveChat(null));
        return;
      }

      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        setExitToast(false);
        if (exitToastTimerRef.current) {
          window.clearTimeout(exitToastTimerRef.current);
          exitToastTimerRef.current = null;
        }
        window.history.back();
      } else {
        lastBackPressRef.current = now;
        setExitToast(true);
        window.history.pushState({ fiChanGuard: true }, '');
        exitToastTimerRef.current = window.setTimeout(() => {
          setExitToast(false);
          exitToastTimerRef.current = null;
        }, 2000);
      }
    };

    window.addEventListener('popstate', handleMobileBack);
    return () => window.removeEventListener('popstate', handleMobileBack);
  }, [
    isLoggedIn,
    showGiftsSection,
    showEmojiPicker,
    showAvatarModal,
    showProfileModal,
    showNewGroupModal,
    showGamesLobby,
    gameInvite,
    gameSession,
    setActiveChat
  ]);

  useEffect(() => () => {
    if (exitToastTimerRef.current) {
      window.clearTimeout(exitToastTimerRef.current);
      exitToastTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (activeChat?.type !== 'private') return;
    const peerUid = activeChat.userObj?.uid
      || (typeof activeChat.id === 'string'
        ? activeChat.id.split('--').find(uid => uid !== auth.currentUser?.uid)
        : null);
    if (!peerUid) return;

    const latestPeer = allRegisteredUsers.find(user => user.uid === peerUid)
      || usersList.find(user => user.uid === peerUid);
    if (!latestPeer) return;
    const updatedName = latestPeer.username || activeChat.name;
    const updatedPfp = latestPeer.pfp || activeChat.userObj?.pfp;
    if (activeChat.name === updatedName && activeChat.userObj?.pfp === updatedPfp) return;

    setActiveChat({
      ...activeChat,
      name: updatedName,
      userObj: {
        ...activeChat.userObj,
        ...latestPeer,
        pfp: latestPeer.pfp || activeChat.userObj?.pfp
      }
    });
  }, [activeChat, allRegisteredUsers, usersList, setActiveChat]);

  useEffect(() => {
    try {
      localStorage.setItem('chat_active_tab', activeTab);
    } catch(e) { console.warn(e); }
  }, [activeTab]);

  useEffect(() => {
    let splashTimer;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      try {
        if (user) {
          const profileSnapshot = await getDoc(doc(db, 'users', user.uid)).catch(error => {
            console.warn('Could not load saved profile from Firestore:', error);
            return null;
          });
          const savedProfile = profileSnapshot?.exists() ? profileSnapshot.data() : {};
          const savedUsername = typeof savedProfile.username === 'string' && savedProfile.username.trim()
            ? savedProfile.username
            : '';
          const savedBio = typeof savedProfile.bio === 'string'
            ? savedProfile.bio
            : localStorage.getItem(`chat_bio_${user.uid}`) || "Hey there! I am using Fi-chan Chat.";
          const savedPfp = typeof savedProfile.pfp === 'string' && savedProfile.pfp
            ? savedProfile.pfp
            : localStorage.getItem(`chat_pfp_${user.uid}`);

          const finalUser = {
            id: socket.id,
            uid: user.uid, 
            username: savedUsername || user.displayName || username || "User",
            bio: savedBio,
            pfp: savedPfp || user.photoURL || `https://api.dicebear.com/7.x/adventurer/svg?seed=${user.displayName || 'Amaya'}`
          };
          
          setCurrentUser(finalUser);
          setIsLoggedIn(true);
          setDoc(doc(db, "users", user.uid), {
            uid: user.uid,
            username: finalUser.username,
            bio: savedBio,
            pfp: finalUser.pfp,
            lastSeen: Date.now()
          }, { merge: true }).catch(e => console.error("Firestore sync error:", e));

          setShowWelcomeSplash(true);
          splashTimer = setTimeout(() => {
            setShowWelcomeSplash(false);
          }, 1500);

          get('chat_active_chat').then((savedChat) => {
            if (savedChat && savedChat.type !== 'ai') {
              activeChatRef.current = savedChat;
              setActiveChatState(savedChat);
              if (savedChat.type === 'private') {
                joinPrivateChat(savedChat.id).catch(error => {
                  if (socketUserReadyRef.current) setNotificationStatus(error.message);
                });
              } else {
                socket.emit('join_chat', savedChat.id);
              }
            } else if (savedChat?.type === 'ai') {
              del('chat_active_chat');
            }
          }).catch(() => del('chat_active_chat'));
        } else {
          setIsLoggedIn(false);
          setCurrentUser(null);
          setMyUserId('');
          setFriendsList([]);
          setIncomingRequests([]);
          setSearchResultUser(null);
          setFriendFeedback('');
          setFriendDirectoryStatus('');
          del('chat_active_chat');
        }
      } catch (err) {
        console.error("Auth Listener Error:", err);
      } finally {
        setAuthLoading(false);
      }
    });

    return () => {
      unsubscribe();
      if (splashTimer) clearTimeout(splashTimer);
    };
  }, [username, joinPrivateChat]);

  useEffect(() => {
    if (!isLoggedIn) return;

    const loginSocketUser = () => {
      const firebaseUser = auth.currentUser;
      if (!currentUserRef.current || !firebaseUser) return;
      socketUserReadyRef.current = false;
      privateChatRoomRef.current = { chatId: null, joined: false, promise: null };
      firebaseUser.getIdToken().then(idToken => {
        socket.timeout(5000).emit('login_user', { ...currentUserRef.current, idToken }, (error, result) => {
          if (error || !result?.ok) {
            socketUserReadyRef.current = false;
            setNotificationStatus(result?.error || 'Could not verify your sign-in with the notification server.');
            return;
          }
          if (typeof result?.serverTime === 'number') {
            serverClockOffsetRef.current = result.serverTime - Date.now();
          }
          if (!result.verified) {
            socketUserReadyRef.current = false;
            setMyUserId('');
            setNotificationStatus('Private chats require Firebase Admin token verification. Configure FIREBASE_SERVICE_ACCOUNT_JSON or application-default credentials on the backend.');
            return;
          }
          socketUserReadyRef.current = true;
          setMyUserId(result.userId || '');
          setFriendDirectoryStatus(result.directoryError || '');
          setNotificationStatus(current => current === 'Private chats require Firebase Admin token verification. Configure FIREBASE_SERVICE_ACCOUNT_JSON or application-default credentials on the backend.'
            ? ''
            : current);
          if (activeChatRef.current?.type === 'private') {
            joinPrivateChat(activeChatRef.current.id)
              .catch(error => setNotificationStatus(error.message));
          }
          if (pushTokenRef.current) registerPushToken(pushTokenRef.current);
        });
      }).catch(error => {
        console.error('Socket authentication failed:', error);
        setNotificationStatus('Could not refresh your sign-in. Please sign in again.');
      });
    };
    const handleSocketDisconnect = () => {
      socketUserReadyRef.current = false;
      privateChatRoomRef.current = { chatId: null, joined: false, promise: null };
    };

    socket.on('connect', loginSocketUser);
    socket.on('disconnect', handleSocketDisconnect);
    if (socket.connected) loginSocketUser();
    return () => {
      socket.off('connect', loginSocketUser);
      socket.off('disconnect', handleSocketDisconnect);
    };
  }, [isLoggedIn, registerPushToken, joinPrivateChat]);

  useEffect(() => {
    if (!isLoggedIn) return;
    let cancelled = false;
    let unsubscribe;

    messagingPromise.then((messaging) => {
      if (!messaging || cancelled) return;
      unsubscribe = onMessage(messaging, (payload) => {
        if (document.visibilityState === 'visible' || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        const data = payload.data || {};
        navigator.serviceWorker.ready.then((registration) => registration.showNotification(
          data.title || 'New message',
          {
            body: data.body || 'You received a new message.',
            icon: data.icon || '/fi-chan-logo.png',
            tag: data.messageId || data.chatId || 'fi-chan-message',
            renotify: true,
            actions: [
              { action: 'like', title: '👍 Like' },
              { action: 'reply', title: '💬 Reply' }
            ],
            data: {
              url: data.url || '/',
              chatId: data.chatId || '',
              messageId: data.messageId || '',
              senderId: data.senderId || '',
              senderName: data.senderName || data.title || 'New message',
              body: data.body || ''
            }
          }
        ));
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [isLoggedIn]);

  useEffect(() => {
    if (theme === 'light') {
      document.body.classList.add('light-theme');
      try { localStorage.setItem('chat_theme', 'light'); } catch(e){}
    } else {
      document.body.classList.remove('light-theme');
      try { localStorage.setItem('chat_theme', 'dark'); } catch(e){}
    }
  }, [theme]);

  useEffect(() => {
    if (chatContainerRef.current) {
      const scrollTimer = setTimeout(() => {
        chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
      }, 50);
      return () => clearTimeout(scrollTimer);
    }
  }, [messages, activeChat]);

  useEffect(() => {
    const container = chatContainerRef.current;
    if (!container || !activeChat || !typingStatus[activeChat.id]?.isTyping) return;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distanceFromBottom <= 100) container.scrollTop = container.scrollHeight;
  }, [typingStatus, activeChat]);

  useEffect(() => {
    if (!activeChat) return;
    const currentChatMessages = messages[activeChat.id] || [];
    if (currentChatMessages.length > 0) {
      const lastMessage = currentChatMessages[currentChatMessages.length - 1];
      const seenArray = Array.isArray(lastMessage.seenBy) ? lastMessage.seenBy : [];
      const myId = getMyId();
      if (lastMessage.senderId !== myId && !seenArray.includes(myId)) {
        if (activeChat.type === 'private' && auth.currentUser?.uid) {
          const pendingKey = `${activeChat.id}:${lastMessage.id}:${myId}`;
          if (seenUpdatePendingRef.current.has(pendingKey)) return;
          seenUpdatePendingRef.current.add(pendingKey);
          const markPrivateMessageSeenInFirestore = async () => {
            const messageQuery = query(
              collection(db, 'private_chats', activeChat.id, 'messages'),
              where('id', '==', lastMessage.id)
            );
            const snapshot = await getDocs(messageQuery);
            if (snapshot.empty) {
              throw new Error('Could not find this private message in Firestore.');
            }
            await Promise.all(snapshot.docs.map(messageDoc => (
              updateDoc(messageDoc.ref, { seenBy: arrayUnion(myId), seenAt: Date.now() })
            )));
          };

          Promise.allSettled([
            joinPrivateChat(activeChat.id).then(() => emitPrivateChatAcknowledgement('messageSeen', {
              chatId: activeChat.id,
              messageId: lastMessage.id
            })),
            markPrivateMessageSeenInFirestore()
          ]).then(results => {
            const successfulUpdate = results.some(result => result.status === 'fulfilled');
            const failedUpdate = results.find(result => result.status === 'rejected');
            if (failedUpdate) {
              const error = failedUpdate.reason instanceof Error
                ? failedUpdate.reason
                : new Error('Private message seen status could not be fully synchronized.');
              console.error('Private message seen update failed:', error);
              setNotificationStatus(error.message);
            }
            if (!successfulUpdate) return;

            rememberPrivateSeenUpdate(activeChat.id, lastMessage.id, myId);
            setMessages(previous => {
              const currentMessages = previous[activeChat.id] || [];
              const updatedMessages = currentMessages.map(message => (
                message.id === lastMessage.id
                  ? { ...message, seenBy: Array.from(new Set([...(message.seenBy || []), myId])) }
                  : message
              ));
              return { ...previous, [activeChat.id]: updatedMessages };
            });
          })
            .finally(() => seenUpdatePendingRef.current.delete(pendingKey));
        } else if (activeChat.type !== 'private') {
          socket.emit("messageSeen", {
            chatId: activeChat.id,
            messageId: lastMessage.id,
            userId: myId
          });
        }
      }
    }
  }, [messages, activeChat, getMyId, joinPrivateChat, rememberPrivateSeenUpdate]);

  useEffect(() => {
    const handleUsersUpdate = (data) => {
      setUsersList(data.filter(u => u.uid !== auth.currentUser?.uid));
      const me = data.find(u => u.id === socket.id);
      if (me) setCurrentUser(prev => ({ ...prev, ...me }));
    };

    const handleGroupsUpdate = (data) => {
      setGroupsList(previousGroups => {
        const groupMap = new Map(previousGroups.map(group => [group.id, group]));
        data.forEach(group => groupMap.set(group.id, group));
        return Array.from(groupMap.values());
      });
    };

    const handleReceiveMessage = (data) => {
      if (data.message.senderId !== auth.currentUser?.uid &&
          (document.visibilityState !== 'visible' || activeChatRef.current?.id !== data.chatId)) {
        const preview = data.message.text || (data.message.fileType ? `Sent ${data.message.fileType}` : 'Sent an attachment');
        triggerInAppAlert({
          title: data.message.senderName || 'New message',
          message: preview,
          chatId: data.chatId
        });
      }
      setMessages(prev => {
        const currentChatMessages = prev[data.chatId] || [];
        const isDuplicate = currentChatMessages.some(msg => msg.id === data.message.id);
        if (isDuplicate) return prev;
        
        return { 
          ...prev, 
          [data.chatId]: [...currentChatMessages, data.message] 
        };
      });
    };

    const handleMessagesUpdated = (data) => {
      const liveSeenUpdates = data.chatId.includes('--')
        ? privateSeenUpdatesRef.current.get(data.chatId)
        : null;
      const incomingMessages = liveSeenUpdates
        ? data.messages.map(message => {
          const rememberedSeenBy = liveSeenUpdates.get(message.id);
          if (!rememberedSeenBy) return message;
          return {
            ...message,
            seenBy: Array.from(new Set([
              ...(Array.isArray(message.seenBy) ? message.seenBy : []),
              ...rememberedSeenBy
            ]))
          };
        })
        : data.messages;
      setMessages(prev => ({ ...prev, [data.chatId]: incomingMessages }));
    };

   // --- Handlers ---
  const handleUserTyping = (data) => {
    if (typeof data.chatId !== 'string' || !data.chatId) return;
    if (data.chatId.includes('--')) {
      const currentTimer = privateTypingExpiryTimersRef.current.get(data.chatId);
      if (currentTimer) window.clearTimeout(currentTimer);
      privateTypingExpiryTimersRef.current.delete(data.chatId);
      if (data.isTyping) {
        const timer = window.setTimeout(() => {
          privateTypingExpiryTimersRef.current.delete(data.chatId);
          setTypingStatus(previous => ({
            ...previous,
            [data.chatId]: { isTyping: false, user: data.username || 'User' }
          }));
        }, 5000);
        privateTypingExpiryTimersRef.current.set(data.chatId, timer);
      }
    }
    setTypingStatus((prev) => ({
      ...prev,
      [data.chatId]: { isTyping: Boolean(data.isTyping), user: data.username || 'User' },
    }));
  };

  const handleUserSeenUpdate = ({ chatId, messageId, userId }) => {
    if (typeof chatId !== 'string' || !chatId) return;
    if (chatId.includes('--')) rememberPrivateSeenUpdate(chatId, messageId, userId);
    setMessages((prev) => {
      const updated = { ...prev };
      const chatMsgs = updated[chatId] ? [...updated[chatId]] : [];
      const msgIndex = chatMsgs.findIndex((m) => m.id === messageId);
      const seenBy = Array.isArray(chatMsgs[msgIndex]?.seenBy) ? chatMsgs[msgIndex].seenBy : [];
      if (msgIndex !== -1 && !seenBy.includes(userId)) {
        chatMsgs[msgIndex] = {
          ...chatMsgs[msgIndex],
          seenBy: [...seenBy, userId],
          seenAt: Date.now()
        };
      }
      updated[chatId] = chatMsgs;
      return updated;
    });
  };

  const handleMessageDeleted = ({ chatId, messageId }) => {
    setMessages((prev) => {
      const chatMsgs = prev[chatId]
        ? prev[chatId].filter((m) => m.id !== messageId)
        : [];
      return { ...prev, [activeChatRef.current?.id || chatId]: chatMsgs };
    });
  };

  const handlePushNotification = (notif) => {
    triggerInAppAlert(notif);
  };

  const handleFriendStateUpdated = (payload = {}) => {
    const profilesByUid = new Map(registeredUsersRef.current.map(user => [user.uid, user]));
    if (typeof payload.userId === 'string') setMyUserId(payload.userId);
    if (Array.isArray(payload.friends)) {
      setFriendsList(payload.friends.map(friend => ({
        ...profilesByUid.get(friend.uid),
        ...friend
      })));
    }
    if (Array.isArray(payload.incomingRequests)) {
      setIncomingRequests(payload.incomingRequests.map(request => ({
        ...profilesByUid.get(request.uid),
        ...request
      })));
    }
    setSearchResultUser(previous => {
      if (!previous) return previous;
      return {
        ...previous,
        isAlreadyFriend: payload.friends?.some(friend => friend.uid === previous.uid) || false,
        isPendingIn: payload.incomingRequests?.some(request => request.uid === previous.uid) || false,
        isPendingOut: payload.outgoingRequests?.includes(previous.uid) || false
      };
    });
    if (typeof payload.error === 'string') setFriendDirectoryStatus(payload.error);
  };

  const handleMessageReactionUpdated = ({ chatId, messageId, reactions }) => {
    if (typeof chatId !== 'string' || typeof messageId !== 'string') return;
    setMessages(previous => {
      const currentMessages = previous[chatId] || [];
      const updatedMessages = currentMessages.map(message => (
        message.id === messageId ? { ...message, reactions } : message
      ));
      return { ...previous, [chatId]: updatedMessages };
    });
  };

  // 🎮 Game Handlers
  const handleReceiveGameInvite = (data) => {
    setGameInvite(data);
  };

  const handleGameStarted = (data) => {
    setGameInvite(null); // Invitation popup close
    setGameSession(data); // Launch Game Modal
  };

  const handleGameInviteRejected = ({ gameName } = {}) => {
    alert(`${gameName || 'Game'} request was declined. ❌`);
  };

  const handleGameInviteError = ({ message } = {}) => {
    alert(message || 'The game invitation could not be sent.');
  };

  const handleGameInviteSent = ({ gameName } = {}) => {
    alert(`${gameName || 'Game'} invite sent! 🎮`);
  };

  // --- 1. ATTACH ALL SOCKET LISTENERS (ONCE) ---
  socket.on("update_users", handleUsersUpdate);
  socket.on("update_groups", handleGroupsUpdate);
  socket.on("receive_message", handleReceiveMessage);
  socket.on("messages_updated", handleMessagesUpdated);
  socket.on("user_typing", handleUserTyping);
  socket.on("userSeenUpdate", handleUserSeenUpdate);
  socket.on("message_deleted", handleMessageDeleted);
  socket.on("push_notification", handlePushNotification);
  socket.on("message_reaction_updated", handleMessageReactionUpdated);
  socket.on("friend_state_updated", handleFriendStateUpdated);

  // Game Socket Listeners
  socket.on("receive_game_invite", handleReceiveGameInvite);
  socket.on("game_started", handleGameStarted);
  socket.on("game_invite_rejected", handleGameInviteRejected);
  socket.on("game_invite_error", handleGameInviteError);
  socket.on("game_invite_sent", handleGameInviteSent);

  // --- 2. SINGLE CLEANUP RETURN FUNCTION ---
  return () => {
    socket.off("update_users", handleUsersUpdate);
    socket.off("update_groups", handleGroupsUpdate);
    socket.off("receive_message", handleReceiveMessage);
    socket.off("messages_updated", handleMessagesUpdated);
    socket.off("user_typing", handleUserTyping);
    socket.off("userSeenUpdate", handleUserSeenUpdate);
    socket.off("message_deleted", handleMessageDeleted);
    socket.off("push_notification", handlePushNotification);
    socket.off("message_reaction_updated", handleMessageReactionUpdated);
    socket.off("friend_state_updated", handleFriendStateUpdated);

    // Game Listeners Cleanup
    socket.off("receive_game_invite", handleReceiveGameInvite);
    socket.off("game_started", handleGameStarted);
    socket.off("game_invite_rejected", handleGameInviteRejected);
    socket.off("game_invite_error", handleGameInviteError);
    socket.off("game_invite_sent", handleGameInviteSent);
  };
}, [rememberPrivateSeenUpdate, triggerInAppAlert]);

  useEffect(() => {
    if (!activeChat || !auth.currentUser) return;
    const isGlobal = activeChat.id === 'global-group' || activeChat.id === 'global' || activeChat.name === 'Global Group';
    
    if (!isGlobal && activeChat.type === 'private') {
      const q = query(
        collection(db, "private_chats", activeChat.id, "messages"),
        orderBy("timestampRaw", "asc")
      );

      const unsubscribe = onSnapshot(q, (snapshot) => {
        const fetchedMsgs = snapshot.docs
          .map(messageDoc => messageDoc.data())
          .filter(message => !message._fiUploadChunk);
        setMessages(prev => {
          const currentList = prev[activeChat.id] || [];
          const msgMap = new Map();
          currentList.forEach(m => msgMap.set(m.id, m));
          const liveSeenUpdates = privateSeenUpdatesRef.current.get(activeChat.id);
          fetchedMsgs.forEach(message => {
            const currentMessage = msgMap.get(message.id);
            const rememberedSeenBy = liveSeenUpdates?.get(message.id) || new Set();
            const seenBy = Array.from(new Set([
              ...(Array.isArray(message.seenBy) ? message.seenBy : []),
              ...(Array.isArray(currentMessage?.seenBy) ? currentMessage.seenBy : []),
              ...rememberedSeenBy
            ]));
            const currentUid = auth.currentUser?.uid;
            const seenAt = message.seenAt || currentMessage?.seenAt || (
              message.senderId === currentUid
              && seenBy.some(id => id && id !== currentUid)
                ? Date.now()
                : undefined
            );
            msgMap.set(message.id, { ...message, seenBy, seenAt });
          });

          const mergedList = Array.from(msgMap.values()).sort((a, b) => {
            const diff = (a.timestampRaw || 0) - (b.timestampRaw || 0);
            if (diff !== 0) return diff;
            return String(a.id || '').localeCompare(String(b.id || ''));
          });
          return { ...prev, [activeChat.id]: mergedList };
        });
      }, (error) => console.error("Firestore Listen Error:", error));

      return () => unsubscribe();
    }
  }, [activeChat]);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = () => {
        const audioBlob = new Blob(chunks, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.readAsDataURL(audioBlob);
        reader.onloadend = () => {
          sendVoiceMessage(reader.result);
        };
      };

      setRecordingTime(0);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => setRecordingTime(prev => prev + 1), 1000);

      recorder.start();
      setMediaRecorder(recorder);
      setIsRecording(true);
    } catch (err) {
      setShowMicErrorModal(true);
    }
  };

  const stopRecording = () => {
    if (mediaRecorder && isRecording) {
      clearInterval(timerRef.current);
      mediaRecorder.stop();
      mediaRecorder.stream.getTracks().forEach(track => track.stop());
      setIsRecording(false);
    }
  };

  const cancelRecording = () => {
    if (mediaRecorder && isRecording) {
      clearInterval(timerRef.current);
      mediaRecorder.onstop = null; 
      mediaRecorder.stop();
      mediaRecorder.stream.getTracks().forEach(track => track.stop());
      setIsRecording(false);
      setRecordingTime(0);
    }
  };

  const formatRecordingTime = (secs) => {
    const mins = Math.floor(secs / 60);
    const remainingSecs = secs % 60;
    return `${mins}:${remainingSecs < 10 ? '0' : ''}${remainingSecs}`;
  };

  const sendVoiceMessage = (base64Audio) => {
    if (!activeChat) return;
    const msgId = `msg-${Date.now()}`;
    const currentUserId = getMyId();
    const now = new Date();
    const timestampRaw = Date.now() + serverClockOffsetRef.current;

    const msgObject = {
      id: msgId,
      senderId: currentUserId,
      senderName: currentUser?.username || "User",
      text: "",
      fileUrl: base64Audio,
      fileType: 'audio',
      timeFormatted: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      dateFormatted: now.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
      timestampRaw,
      seenBy: [currentUserId],
      pfp: currentUser?.pfp || null,
      reactions: {}
    };

    setMessages(prev => ({
      ...prev,
      [activeChat.id]: [...(prev[activeChat.id] || []), msgObject]
    }));

    socket.emit('send_message', {
      chatId: activeChat.id,
      senderId: currentUserId,
      senderName: currentUser?.username || "User",
      pfp: currentUser?.pfp || null,
      text: "",
      fileUrl: base64Audio,
      fileType: 'audio',
      timeFormatted: msgObject.timeFormatted,
      dateFormatted: msgObject.dateFormatted,
      timestampRaw: msgObject.timestampRaw,
      id: msgId
    });

    const isGlobal = activeChat.id === 'global-group' || activeChat.id === 'global' || activeChat.name === 'Global Group';
    if (!isGlobal && activeChat.type === 'private') {
      addDoc(collection(db, "private_chats", activeChat.id, "messages"), msgObject)
        .catch(err => console.error("Firestore Audio Save Error:", err));
    }
  };

  const handleDelete = async (messageId) => {
    if (!activeChat) return;
    const isGlobal = activeChat.id === 'global-group' || activeChat.id === 'global' || activeChat.name === 'Global Group';

    setMessages(prev => {
      const chatMsgs = prev[activeChat.id] ? prev[activeChat.id].filter(m => m.id !== messageId) : [];
      return { ...prev, [activeChat.id]: chatMsgs };
    });

    socket.emit('delete_message', { chatId: activeChat.id, messageId });
    setActiveMenuMsgId(null);

    if (!isGlobal && activeChat.type === 'private') {
      try {
        const q = query(collection(db, "private_chats", activeChat.id, "messages"), where("id", "==", messageId));
        const querySnapshot = await getDocs(q);
        
        querySnapshot.forEach(async (document) => {
          await deleteDoc(doc(db, "private_chats", activeChat.id, "messages", document.id));
        });
      } catch (err) {
        console.error("Firestore Delete Error:", err);
      }
    }
  };

  const selectChat = useCallback((chatObj) => {
    setActiveChat(chatObj);
    if (chatObj.type === 'private') {
      joinPrivateChat(chatObj.id).catch(error => {
        if (socketUserReadyRef.current) setNotificationStatus(error.message);
      });
    } else {
      socket.emit('join_chat', chatObj.id);
    }
    setReplyToMsg(null);
    setEditMsg(null);
    set('chat_active_chat', chatObj).catch(err => console.error("IDB Set Error:", err));
  }, [setActiveChat, joinPrivateChat]);

  const selectChatById = useCallback((chatId) => {
    if (typeof chatId !== 'string' || !chatId) return null;
    const participantIds = chatId.split('--');
    if (participantIds.length === 2) {
      const peerUid = participantIds.find(uid => uid !== auth.currentUser?.uid);
      const peer = allRegisteredUsers.find(user => user.uid === peerUid)
        || usersList.find(user => user.uid === peerUid);
      const chat = {
        id: chatId,
        name: peer?.username || 'Direct chat',
        type: 'private',
        userObj: peer || { uid: peerUid }
      };
      selectChat(chat);
      return chat;
    }

    const group = groupsList.find(item => item.id === chatId);
    if (group) {
      const chat = { id: group.id, name: group.name, type: 'group' };
      selectChat(chat);
      return chat;
    }
    if (chatId === 'global' || chatId === 'global-group') {
      const chat = { id: chatId, name: 'Global Group', type: 'group' };
      selectChat(chat);
      return chat;
    }
    return null;
  }, [allRegisteredUsers, groupsList, selectChat, usersList]);

  const openAlertChat = () => {
    const chatId = pushNotificationAlert?.chatId;
    if (chatId) selectChatById(chatId);
    else if (pushNotificationAlert?.type?.startsWith('FRIEND_')) setActiveTab('friends');
    dismissPushAlert();
  };

  useEffect(() => {
    if (!isLoggedIn || !('serviceWorker' in navigator)) return;

    const handleServiceWorkerMessage = (event) => {
      if (event.data?.type === 'OPEN_CHAT') selectChatById(event.data.chatId);
    };
    navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);

    const params = new URLSearchParams(window.location.search);
    const chatId = params.get('chatId');
    const action = params.get('pushAction');
    if (action) {
      setPendingPushAction({
        action,
        chatId: chatId || '',
        messageId: params.get('messageId') || '',
        senderId: params.get('senderId') || ''
      });
    } else if (chatId) {
      selectChatById(chatId);
    }
    if (chatId || action) {
      params.delete('chatId');
      params.delete('pushAction');
      params.delete('messageId');
      params.delete('senderId');
      const query = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    }

    return () => navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage);
  }, [isLoggedIn, selectChatById]);

  useEffect(() => {
    if (!isLoggedIn || !pendingPushAction) return;
    const { action, chatId, messageId, senderId, senderName, body } = pendingPushAction;
    setPendingPushAction(null);

    const processPushAction = async () => {
      if (action === 'like') {
        if (!chatId || !messageId || !senderId || !auth.currentUser) {
          throw new Error('This notification does not contain a valid message to like.');
        }
        const idToken = await auth.currentUser.getIdToken();
        const response = await fetch(`${getBackendBaseUrl()}/api/push/like`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({ chatId, messageId, senderId })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not like this message.');
        return;
      }

      if (action === 'reply') {
        const selectedChat = selectChatById(chatId);
        if (selectedChat?.type !== 'private' || !messageId) {
          throw new Error('Could not open this private message to reply.');
        }

        const replyQuery = query(
          collection(db, 'private_chats', chatId, 'messages'),
          where('id', '==', messageId)
        );
        const replySnapshot = await getDocs(replyQuery);
        const targetMessage = replySnapshot.docs
          .map(messageDoc => messageDoc.data())
          .find(message => message.senderId === senderId);
        if (!targetMessage) {
          throw new Error('The original message is no longer available to reply to.');
        }
        setReplyToMsg({
          id: messageId,
          senderName: targetMessage.senderName || senderName || 'User',
          text: targetMessage.text || (targetMessage.fileType ? 'Attachment' : body || 'Message'),
          senderId,
          fromPush: true
        });
        window.setTimeout(() => messageInputRef.current?.focus(), 0);
      }
    };

    processPushAction().catch(error => {
      console.error('Notification action failed:', error);
      triggerInAppAlert({
        title: action === 'like' ? 'Like failed' : 'Reply could not be opened',
        message: error.message
      });
    });
  }, [isLoggedIn, pendingPushAction, selectChatById, triggerInAppAlert]);

  const handleReaction = async (messageId, emoji) => {
    if (!activeChat) return;
    const myId = getMyId();
    const targetChat = activeChat;
    const currentMessages = messages[targetChat.id] || [];
    const targetMessage = currentMessages.find(message => message.id === messageId);
    if (!targetMessage) return;

    const updatedReactions = { ...(targetMessage.reactions || {}) };
    if (updatedReactions[myId] === emoji) {
      delete updatedReactions[myId];
    } else {
      updatedReactions[myId] = emoji;
    }

    setMessages(previous => ({
      ...previous,
      [targetChat.id]: (previous[targetChat.id] || []).map(message => (
        message.id === messageId
          ? { ...message, reactions: updatedReactions }
          : message
      ))
    }));

    socket.emit('react_message', {
      chatId: targetChat.id,
      messageId,
      userId: myId,
      emoji
    });

    setActiveMenuMsgId(null);

    const isGlobal = targetChat.id === 'global-group'
      || targetChat.id === 'global'
      || targetChat.name === 'Global Group';
    if (!isGlobal && targetChat.type === 'private') {
      try {
        const reactionQuery = query(
          collection(db, 'private_chats', targetChat.id, 'messages'),
          where('id', '==', messageId)
        );
        const snapshot = await getDocs(reactionQuery);
        if (snapshot.empty) {
          throw new Error('Could not find this private message in Firestore.');
        }
        await Promise.all(snapshot.docs.map(docSnap => (
          updateDoc(docSnap.ref, { reactions: updatedReactions })
        )));
      } catch (error) {
        console.error('Firestore Reaction Save Error:', error);
        setNotificationStatus(`Could not save reaction: ${error.message || 'Firestore update failed.'}`);
      }
    }
  };

  const sendAiReply = async (prompt, targetChat = activeChat) => {
    const cleanedPrompt = prompt.trim();
    if (!cleanedPrompt || !targetChat) return;

    const isAiChatOnly = targetChat.type === 'ai';
    const chatId = isAiChatOnly ? AI_BOT_ID : targetChat.id;

    setIsAiThinking(true);

    try {
      const response = await fetch(`${getAiBackendUrl()}/api/ai-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: cleanedPrompt,
          userName: currentUser?.username || 'User'
        })
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || 'AI request failed.');
      }

      const replyText = payload.reply || 'I am here if you want to talk again.';
      const replyTime = new Date();
      const aiTimestampRaw = Date.now() + serverClockOffsetRef.current;
      const aiMessage = {
        id: `ai-bot-${Date.now()}`,
        senderId: AI_BOT_ID,
        senderName: AI_BOT.name,
        text: replyText,
        timeFormatted: replyTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        dateFormatted: replyTime.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
        timestampRaw: aiTimestampRaw,
        pfp: AI_BOT.pfp,
        reactions: {}
      };

      setMessages(prev => ({
        ...prev,
        [chatId]: [...(prev[chatId] || []), aiMessage]
      }));

      if (!isAiChatOnly) {
        const isGlobal = targetChat.id === 'global-group' || targetChat.id === 'global' || targetChat.name === 'Global Group';
        socket.emit('send_message', {
          chatId: targetChat.id,
          senderId: AI_BOT_ID,
          senderName: AI_BOT.name,
          pfp: AI_BOT.pfp,
          text: replyText,
          timeFormatted: aiMessage.timeFormatted,
          dateFormatted: aiMessage.dateFormatted,
          timestampRaw: aiMessage.timestampRaw,
          id: aiMessage.id,
          isAi: true,
          replyTo: null
        });
        if (!isGlobal && targetChat.type === 'private') {
          await addDoc(collection(db, 'private_chats', targetChat.id, 'messages'), { ...aiMessage, seenBy: [AI_BOT_ID] }).catch(err => console.error('AI reply save failed:', err));
        }
      }
    } catch (error) {
      const errorMessage = {
        id: `ai-error-${Date.now()}`,
        senderId: AI_BOT_ID,
        senderName: AI_BOT.name,
        text: `I hit a problem: ${error.message}. Please add OPENAI_API_KEY or GEMINI_API_KEY in the backend env and try again.`,
        timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        dateFormatted: new Date().toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
        timestampRaw: Date.now() + serverClockOffsetRef.current,
        pfp: AI_BOT.pfp,
        reactions: {}
      };

      setMessages(prev => ({
        ...prev,
        [chatId]: [...(prev[chatId] || []), errorMessage]
      }));
    } finally {
      setIsAiThinking(false);
    }
  };

  const sendMessageText = async (messageText) => {
    if (!messageText.trim() || !activeChat) return;

    const trimmedMessage = messageText.trim();
    const isMentioningAi = /(^|\s)@ai(\b|$)/i.test(trimmedMessage);
    const isReplyingToAi = Boolean(
      replyToMsg && (
        replyToMsg.isAi
        || replyToMsg.senderId === AI_BOT_ID
        || replyToMsg.senderId === 'fi-chan-ai'
        || /ai\s*assistant|fi-chan\s*ai/i.test(replyToMsg.senderName || '')
      )
    );

    if (isMentioningAi || isReplyingToAi) {
      const currentReply = replyToMsg;
      const targetChat = activeChat;
      const cleanPrompt = trimmedMessage.replace(/(^|\s)@ai\b\s*/gi, ' ').trim();
      const replySenderName = isReplyingToAi ? AI_BOT.name : currentReply?.senderName;
      const replyContextText = currentReply
        ? `[User is replying to ${replySenderName}'s message: "${currentReply.text || 'Attachment'}"]\n`
        : '';
      const finalPromptForAi = `${replyContextText}User's reply: ${cleanPrompt || 'Hello!'}`;
      const currentUserId = getMyId();
      const now = new Date();
      const timestampRaw = Date.now() + serverClockOffsetRef.current;
      const userMessage = {
        id: `msg-${Date.now()}`,
        senderId: currentUserId,
        senderName: currentUser?.username || 'User',
        text: messageText,
        timeFormatted: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        dateFormatted: now.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
        timestampRaw,
        seenBy: [currentUserId],
        pfp: currentUser?.pfp || null,
        replyTo: currentReply
          ? {
              id: currentReply.id,
              senderName: replySenderName,
              text: currentReply.text || '📷 Attachment'
            }
          : null,
        reactions: {}
      };

      updateComposerDraft('');
      setReplyToMsg(null);
      setShowEmojiPicker(false);

      const isAiChatOnly = targetChat.type === 'ai';
      const chatId = isAiChatOnly ? AI_BOT_ID : targetChat.id;
      setMessages(previous => ({
        ...previous,
        [chatId]: [...(previous[chatId] || []), userMessage]
      }));

      if (!isAiChatOnly) {
        socket.emit('send_message', {
          chatId: targetChat.id,
          senderId: currentUserId,
          senderName: currentUser?.username || 'User',
          pfp: currentUser?.pfp || null,
          text: messageText,
          timeFormatted: userMessage.timeFormatted,
          dateFormatted: userMessage.dateFormatted,
          timestampRaw: userMessage.timestampRaw,
          id: userMessage.id,
          replyTo: userMessage.replyTo
        });

        if (targetChat.type === 'private') {
          stopPrivateTyping(targetChat.id);
          addDoc(collection(db, 'private_chats', targetChat.id, 'messages'), userMessage)
            .catch(error => console.error('AI prompt save failed:', error));
        } else {
          socket.emit('typing', {
            chatId: targetChat.id,
            username: currentUser?.username || 'User',
            isTyping: false
          });
        }
      }

      await sendAiReply(finalPromptForAi, targetChat);
      return;
    }

    if (editMsg) {
      const targetMsgId = editMsg.id;
      const updatedText = messageText.trim();
      const targetChat = activeChat;

      setMessages(previous => ({
        ...previous,
        [targetChat.id]: (previous[targetChat.id] || []).map(message => (
          message.id === targetMsgId
            ? { ...message, text: updatedText, isEdited: true }
            : message
        ))
      }));

      socket.emit('edit_message', {
        chatId: targetChat.id,
        messageId: targetMsgId,
        newText: updatedText
      });
      setEditMsg(null);
      updateComposerDraft('');

      const isGlobal = targetChat.id === 'global-group'
        || targetChat.id === 'global'
        || targetChat.name === 'Global Group';
      if (!isGlobal && targetChat.type === 'private') {
        try {
          const editQuery = query(
            collection(db, 'private_chats', targetChat.id, 'messages'),
            where('id', '==', targetMsgId)
          );
          const snapshot = await getDocs(editQuery);
          if (snapshot.empty) {
            throw new Error('Could not find this private message in Firestore.');
          }
          await Promise.all(snapshot.docs.map(docSnap => (
            updateDoc(docSnap.ref, { text: updatedText, isEdited: true })
          )));
        } catch (error) {
          console.error('Firestore Edit Save Error:', error);
          setNotificationStatus(`Could not save edited message: ${error.message || 'Firestore update failed.'}`);
        }
      }
      return;
    }

    const msgId = `msg-${Date.now()}`;
    const currentUserId = getMyId();
    const now = new Date();
    const timestampRaw = Date.now() + serverClockOffsetRef.current;

    const msgObject = {
      id: msgId,
      senderId: currentUserId, 
      senderName: currentUser?.username || "User",
      text: messageText,
      timeFormatted: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      dateFormatted: now.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
      timestampRaw,
      seenBy: [currentUserId],
      pfp: currentUser?.pfp || null,
      replyTo: replyToMsg ? { id: replyToMsg.id, senderName: replyToMsg.senderName, text: replyToMsg.text || "📷 Attachment" } : null,
      reactions: {}
    };

    const textToSend = messageText;
    const replyTarget = replyToMsg;

    if (activeChat.type === 'private' && replyTarget?.fromPush) {
      updateComposerDraft('');
      setReplyToMsg(null);
      setShowEmojiPicker(false);
      try {
        const user = auth.currentUser;
        if (!user) throw new Error('Sign in again before sending this reply.');
        const idToken = await user.getIdToken();
        const response = await fetch(`${getBackendBaseUrl()}/api/push/reply`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({
            chatId: activeChat.id,
            messageId: replyTarget.id,
            senderId: replyTarget.senderId,
            replyId: msgId,
            text: textToSend
          })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not send this reply.');
        setMessages(previous => {
          const currentMessages = previous[activeChat.id] || [];
          if (currentMessages.some(message => message.id === result.message?.id)) return previous;
          return {
            ...previous,
            [activeChat.id]: [...currentMessages, result.message || msgObject]
          };
        });
        stopPrivateTyping(activeChat.id);
      } catch (error) {
        console.error('Push reply send failed:', error);
        updateComposerDraft(textToSend);
        setReplyToMsg(replyTarget);
        triggerInAppAlert({ title: 'Reply failed', message: error.message });
      }
      return;
    }

    updateComposerDraft('');
    setReplyToMsg(null);
    setShowEmojiPicker(false);

    setMessages(prev => ({
      ...prev,
      [activeChat.id]: [...(prev[activeChat.id] || []), msgObject]
    }));

    socket.emit('send_message', {
      chatId: activeChat.id,
      senderId: currentUserId,
      senderName: currentUser?.username || "User",
      pfp: currentUser?.pfp || null,
      text: textToSend,
      timeFormatted: msgObject.timeFormatted,
      dateFormatted: msgObject.dateFormatted,
      timestampRaw: msgObject.timestampRaw,
      id: msgId,
      replyTo: msgObject.replyTo
    });
    
    if (activeChat.type === 'private') {
      stopPrivateTyping(activeChat.id);
    } else {
      socket.emit('typing', { chatId: activeChat.id, username: currentUser?.username || 'User', isTyping: false });
    }

    const isGlobal = activeChat.id === 'global-group' || activeChat.id === 'global' || activeChat.name === 'Global Group';
    if (!isGlobal && activeChat.type === 'private') {
      addDoc(collection(db, "private_chats", activeChat.id, "messages"), msgObject)
        .catch(error => console.error("Firestore Save Error:", error));
    }
  };

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    const chat = activeChat;
    e.target.value = '';
    if (!files.length || !chat) return;

    const isPrivateChat = chat.id.includes('--');
    const maxFileBytes = isPrivateChat ? PRIVATE_CHAT_FILE_MAX_BYTES : GROUP_CHAT_FILE_MAX_BYTES;
    const oversizedFile = files.find(file => file.size > maxFileBytes);
    if (oversizedFile) {
      const maxFileSize = isPrivateChat ? 20 : 15;
      alert(`${oversizedFile.name} is over the ${maxFileSize} MB file limit.`);
      return;
    }

    const currentUserId = getMyId();
    const reply = replyToMsg;
    const isGlobal = chat.id === 'global-group' || chat.id === 'global' || chat.name === 'Global Group';
    for (const file of files) {
      try {
        const uploadedUrl = await uploadFile(file, 'chat', chat.id);
        const fileType = file.type.startsWith('image/') ? 'image'
          : file.type.startsWith('video/') ? 'video'
            : file.type.startsWith('audio/') ? 'audio' : 'file';
        const now = new Date();
        const timestampRaw = Date.now() + serverClockOffsetRef.current;
        const msgObject = {
          id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          senderId: currentUserId,
          senderName: currentUser?.username || 'User',
          text: '',
          fileUrl: uploadedUrl,
          fileType,
          fileName: file.webkitRelativePath || file.name,
          fileSize: file.size,
          timeFormatted: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          dateFormatted: now.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
          timestampRaw,
          seenBy: [currentUserId],
          replyTo: reply ? { id: reply.id, senderName: reply.senderName, text: reply.text || 'Attachment' } : null,
          reactions: {}
        };

        setMessages(prev => ({ ...prev, [chat.id]: [...(prev[chat.id] || []), msgObject] }));
        socket.emit('send_message', {
          chatId: chat.id,
          senderId: currentUserId,
          senderName: currentUser?.username || 'User',
          pfp: currentUser?.pfp || null,
          text: '',
          fileUrl: uploadedUrl,
          fileType,
          fileName: file.webkitRelativePath || file.name,
          fileSize: file.size,
          timestampRaw: msgObject.timestampRaw,
          id: msgObject.id,
          replyTo: msgObject.replyTo
        });

        if (!isGlobal && chat.type === 'private') {
          await addDoc(collection(db, 'private_chats', chat.id, 'messages'), msgObject);
        }
      } catch (error) {
        console.error(`Upload failed for ${file.name}:`, error);
        alert(`Could not upload ${file.name}: ${getUploadErrorMessage(error)}`);
        break;
      }
    }
    setReplyToMsg(null);
  };

  const handleProfilePhotoUpload = (event, setPhoto, setPhotoFile) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      alert('Please choose an image file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      alert('Profile photos must be 10 MB or smaller.');
      return;
    }

    setPhotoFile(file);
    setPhoto(URL.createObjectURL(file));
  };

// 🎮 Game Invite Send Handler
  const handleStartGameClick = () => {
    if (!activeChat || activeChat.type !== 'private') {
      return alert('Games are available in private chats only right now.');
    }
    setShowGamesLobby(true);
  };

  const sendGameInvite = (game) => {
    const targetUserId = activeChat?.userObj?.uid || activeChat?.userObj?.id;
    if (!targetUserId) return alert('This chat partner is not available for a game invite.');

    socket.emit('send_game_invite', {
      toUserId: targetUserId,
      senderName: currentUser?.username || 'Friend',
      chatId: activeChat.id,
      gameId: game.id,
      gameName: game.name
    });
    setShowGamesLobby(false);
  };

  const handleQuickPlay = () => {
    sendGameInvite({ id: 'tic-tac-toe', name: 'Tic-Tac-Toe' });
  };

  // 🎮 Accept Invite
  const handleAcceptInvite = () => {
    if (!gameInvite) return;
    socket.emit('accept_game_invite', {
      gameRoomId: gameInvite.gameRoomId
    });
    setGameInvite(null);
  };

  // 🎮 Decline Invite
  const handleRejectInvite = () => {
    if (!gameInvite) return;
    socket.emit('reject_game_invite', {
      gameRoomId: gameInvite.gameRoomId
    });
    setGameInvite(null);
  };

  const handleTypingInput = (value) => {
    rememberComposerDraft(value);
    if (!activeChat) return;
    const isTyping = value.length > 0;
    if (activeChat.type !== 'private') {
      socket.emit('typing', { chatId: activeChat.id, username: currentUser?.username || 'User', isTyping });
      return;
    }

    const chatId = activeChat.id;
    if (!isTyping) {
      stopPrivateTyping(chatId);
      return;
    }
    if (privateTypingChatRef.current && privateTypingChatRef.current !== chatId) {
      stopPrivateTyping(privateTypingChatRef.current);
    }
    const now = Date.now();
    if (privateTypingChatRef.current !== chatId || now - privateTypingLastSentAtRef.current >= 2000) {
      privateTypingChatRef.current = chatId;
      updatePrivateTyping(chatId, true);
      privateTypingLastSentAtRef.current = now;
    }
    if (privateTypingTimerRef.current) window.clearTimeout(privateTypingTimerRef.current);
    privateTypingTimerRef.current = window.setTimeout(() => stopPrivateTyping(chatId), 1500);
  };

  const handleCreateGroup = (e) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;

    const groupId = `group-${Date.now()}`;
    const groupData = {
      name: newGroupName.trim(),
      description: 'Public Session Room',
      createdBy: currentUser?.username || 'User',
      createdByUid: auth.currentUser?.uid || null,
      createdAt: Date.now()
    };

    setDoc(doc(db, 'groups', groupId), groupData)
      .then(() => {
        socket.emit('create_group', { id: groupId, ...groupData });
        setNewGroupName('');
        setShowNewGroupModal(false);
      })
      .catch(error => alert(`Group create failed: ${error.message}`));
  };

  const saveProfileEdit = async () => {
    if (!editUsername.trim()) return alert("Username khali nahi chodh sakte!");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Please sign in again before saving your profile.');

      const finalPfp = editPfpFile
        ? await uploadFile(editPfpFile, 'profile')
        : editPfp || currentUser.pfp;
      if (typeof finalPfp !== 'string' || !finalPfp) {
        throw new Error('Choose a profile picture before saving your changes.');
      }

      const authProfileError = await persistProfile(user, {
        username: editUsername.trim(),
        bio: editBio.trim(),
        pfp: finalPfp
      });

      try {
        localStorage.setItem(`chat_bio_${user.uid}`, editBio.trim());
        localStorage.setItem(`chat_pfp_${user.uid}`, finalPfp);
      } catch (storageErr) {
        console.warn("LocalStorage Quota Exceeded during edit! Handled safely.", storageErr);
      }
      
      const updatedUser = { 
        ...currentUser, 
        username: editUsername.trim(), 
        bio: editBio.trim(), 
        pfp: finalPfp 
      };
      
      setCurrentUser(updatedUser);
      socket.emit('update_profile', updatedUser);
      setEditPfp(finalPfp);
      setEditPfpFile(null);
      setIsEditingProfile(false);
      alert(authProfileError
        ? `Profile saved, but Firebase Auth could not sync: ${authProfileError.message}`
        : "Profile updated permanently! ✨");
    } catch (error) {
      console.error("Update Error:", error.message);
      alert(`Update Fail: ${getUploadErrorMessage(error)}`);
    }
  };

  const handleCopyMyUserId = async () => {
    if (!myUserId) {
      setFriendDirectoryStatus('Your permanent User ID is not available yet. Reconnect and try again.');
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser.');
      await navigator.clipboard.writeText(myUserId);
      setCopiedUserId(true);
      window.setTimeout(() => setCopiedUserId(false), 1800);
    } catch (error) {
      setFriendDirectoryStatus(error.message || 'Could not copy your User ID.');
    }
  };

  const handleSearchByUserId = event => {
    event.preventDefault();
    const targetUserId = searchUserIdInput.trim().toUpperCase();
    if (!targetUserId) {
      setFriendFeedback('Enter a User ID to search.');
      return;
    }
    setFriendFeedback('');
    setSearchResultUser(null);
    setIsSearchingUser(true);
    socket.timeout(5000).emit('search_user_by_id', { targetUserId }, (error, result) => {
      setIsSearchingUser(false);
      if (error || !result?.ok) {
        setFriendFeedback(result?.error || 'Could not search right now. Please try again.');
        return;
      }
      setSearchResultUser(result.user);
    });
  };

  const handleSendFriendRequest = targetUserId => {
    setFriendFeedback('');
    socket.timeout(5000).emit('send_friend_request', { targetUserId }, (error, result) => {
      if (error || !result?.ok) {
        setFriendFeedback(result?.error || 'Could not send friend request. Please retry.');
        return;
      }
      setFriendFeedback(result.message || 'Friend request sent.');
      setSearchResultUser(previous => (
        previous?.userId === targetUserId
          ? { ...previous, isPendingOut: true }
          : previous
      ));
    });
  };

  const handleRespondFriendRequest = (fromUid, accept) => {
    socket.timeout(5000).emit('respond_friend_request', { fromUid, accept }, (error, result) => {
      if (error || !result?.ok) {
        setFriendFeedback(result?.error || 'Could not update the friend request. Please retry.');
        return;
      }
      setFriendFeedback(accept ? 'Friend request accepted. Private chat is now available.' : 'Friend request declined.');
    });
  };

  const handleLogout = async () => {
    try { localStorage.removeItem('chat_active_chat'); } catch(e){}
    if (pushTokenRef.current) {
      await new Promise(resolve => {
        socket.timeout(1500).emit('unregister_push_token', { token: pushTokenRef.current }, () => resolve());
      });
      const messaging = await messagingPromise;
      if (messaging) await deleteToken(messaging).catch(() => {});
      pushTokenRef.current = null;
    }
    await signOut(auth);
    window.location.reload();
  };

  const toggleScroll = () => {
    if (chatContainerRef.current) {
      if (scrollDirectionUp) {
        chatContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        chatContainerRef.current.scrollTo({ top: chatContainerRef.current.scrollHeight, behavior: 'smooth' });
      }
      setScrollDirectionUp(!scrollDirectionUp);
    }
  };

  const executeCopy = (text) => {
    navigator.clipboard.writeText(text);
    setActiveMenuMsgId(null);
  };

  const handleAuthAction = async () => {
    if (!email.trim() || !password.trim()) return alert("Email aur Password daalna zaroori hai!");

    if (isSignUp) {
      if (!username.trim()) return alert("Username toh chun lo bhai!");
      try {
        const userCredential = await createUserWithEmailAndPassword(auth, email.trim(), password.trim());
        const user = userCredential.user;
        const fallbackAvatar = `https://api.dicebear.com/7.x/adventurer/svg?seed=${avatarSeed}`;
        const photoToSave = customPfpFile
          ? await uploadFile(customPfpFile, 'profile')
          : await ensureHostedImage(customPfp || fallbackAvatar);

        const authProfile = { displayName: username.trim() };
        if (!photoToSave.startsWith(FIRESTORE_UPLOAD_PREFIX) && !photoToSave.startsWith('data:image/')) {
          authProfile.photoURL = photoToSave;
        }
        await updateProfile(user, authProfile);

        const userBio = editBio.trim() || "Hey there! I am using Fi-chan Chat.";
        
        try {
          localStorage.setItem(`chat_bio_${user.uid}`, userBio);
          localStorage.setItem(`chat_pfp_${user.uid}`, photoToSave);
        } catch (storageErr) {
          console.warn("LocalStorage Quota Exceeded during signup! Handled safely.", storageErr);
        }

        await setDoc(doc(db, "users", user.uid), {
          uid: user.uid,
          username: username.trim(),
          bio: userBio,
          pfp: photoToSave,
          lastSeen: Date.now()
        }, { merge: true });

        const finalUser = {
          id: socket.id,
          uid: user.uid,
          username: username.trim(),
          bio: userBio,
          pfp: photoToSave
        };

        setCurrentUser(finalUser);
        setIsLoggedIn(true);
        setCustomPfpFile(null);
        setCustomPfp(null);
      } catch (error) {
        alert(`Signup Fail: ${getUploadErrorMessage(error)}`);
      }
    } else {
      try {
        await signInWithEmailAndPassword(auth, email.trim(), password.trim());
      } catch (error) {
        alert(`Login Fail: ${error.message}`);
      }
    }
  };

  composerActionsRef.current = {
    rememberDraft: rememberComposerDraft,
    handleTypingInput,
    sendMessage: sendMessageText,
    cancelEdit: () => {
      setEditMsg(null);
      updateComposerDraft('');
    },
    fileUpload: handleFileUpload,
    startGame: handleStartGameClick,
    startRecording,
    formatRecordingTime,
    cancelRecording,
    stopRecording,
    cancelReply: () => setReplyToMsg(null),
    closeEmojiPicker: () => setShowEmojiPicker(false),
    selectEmoji: emoji => updateComposerDraft(previous => previous + emoji)
  };

  if (authLoading) {
    return (
      <div className="login-container">
        <div className="login-card" style={{ textAlign: 'center' }}>
          <h4>Loading Fi-chan chat... 🚀</h4>
        </div>
      </div>
    );
  }
  
  if (isLoggedIn && showWelcomeSplash) {
    return (
      <div className="welcome-splash-overlay">
        <div className="welcome-splash-card animate-pop-in">
          <UploadedMedia mediaUrl={currentUser?.pfp} alt="User Avatar" className="splash-avatar" onError={(e) => { e.target.src = 'https://api.dicebear.com/7.x/adventurer/svg?seed=Amaya'; }} />
          <h2>Welcome back, <span className="splash-username">@{currentUser?.username}</span>! ✨</h2>
          <p>Setting up your private workspace...</p>
          <div className="splash-loader-bar">
            <div className="splash-loader-progress"></div>
          </div>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) {
    const previewAvatar = customPfp || `https://api.dicebear.com/7.x/adventurer/svg?seed=${avatarSeed}`;
    return (
      <div className="login-container premium-backdrop">
        <div className="glow-sphere sphere-1"></div>
        <div className="glow-sphere sphere-2"></div>

        <div className="login-card glass-card animate-pop-in">
          <div className="login-header">
            <div className="login-logo-wrapper">
              <img src={appLogo} className="app-main-logo premium-logo-glow" alt="Fi-chan Logo" />
              <h1 className="brand-title">Fi-chan <span className="brand-highlight">Chat</span></h1>
            </div>
            <p className="login-subtitle">
              {isSignUp ? "Join the next-gen messaging experience ✨" : "Welcome back! Access your workspace 🚀"}
            </p>
          </div>

          {isSignUp && (
            <div className="signup-extended-section animate-fade-in">
              <div className="login-avatar-preview-box premium-avatar-wrapper">
                <img src={previewAvatar} alt="Profile Preview" className="login-live-avatar" />
                <span className={`avatar-badge ${customPfp ? 'custom-photo-badge' : 'avatar-sparkle-badge'}`}>
                  {customPfp ? '📸 Custom Photo' : '✨ Avatar Active'}
                </span>
              </div>
              
              <div className="avatar-control-buttons">
                <button type="button" className="ctrl-btn shuffle-btn glass-btn" onClick={() => setShowAvatarModal(true)}>
                  🎭 Choose Avatar
                </button>
                <label className="ctrl-btn upload-btn glass-btn">
                  📁 Upload Photo
                  <input type="file" accept="image/*" onChange={async (e) => {
                    await handleProfilePhotoUpload(e, setCustomPfp, setCustomPfpFile);
                  }} style={{ display: 'none' }} />
                </label>
              </div>

              <div className="login-form-group">
                <label className="input-label">Username</label>
                <input 
                  type="text" 
                  className="premium-input"
                  placeholder="e.g. alex_fi" 
                  value={username} 
                  autoComplete="off"
                  onChange={(e) => setUsername(e.target.value)} 
                  maxLength={50} 
                />
              </div>

              <div className="login-form-group">
                <label className="input-label">Bio / Status</label>
                <textarea 
                  className="premium-input textarea-input"
                  placeholder="Write a cool bio... ✍️" 
                  value={editBio} 
                  autoComplete="off"
                  onChange={(e) => setEditBio(e.target.value)} 
                  maxLength={100} 
                  rows={2} 
                />
              </div>
            </div>
          )}

          <div className="login-form-group">
            <label className="input-label">Email Address</label>
            <input 
              type="email" 
              className="premium-input"
              placeholder="name@gmail.com" 
              value={email} 
              autoComplete="off"
              onChange={(e) => setEmail(e.target.value)} 
            />
          </div>

          <div className="login-form-group">
            <label className="input-label">Password</label>
            <div className="password-input-wrapper">
              <input 
                type={showPassword ? "text" : "password"} 
                className="premium-input password-field"
                placeholder="••••••••••••" 
                value={password} 
                autoComplete="new-password"
                onChange={(e) => setPassword(e.target.value)} 
              />
              <button 
                type="button" 
                className="password-toggle-btn"
                onClick={() => setShowPassword(!showPassword)}
                tabIndex="-1"
              >
                {showPassword ? "👁️" : "🙈"}
              </button>
            </div>
          </div>

          <button className="login-submit-btn premium-btn-gradient" onClick={handleAuthAction}>
            {isSignUp ? "Create Account ✨" : "Sign In Securely →"}
          </button>

          <div className="auth-toggle-footer">
            <p onClick={() => { setIsSignUp(!isSignUp); setEmail(''); setPassword(''); setUsername(''); }}>
              {isSignUp ? (
                <>Already have an account? <span className="link-highlight">Log In</span></>
              ) : (
                <>New to Fi-chan Chat? <span className="link-highlight">Create an account</span></>
              )}
            </p>
          </div>
        </div>

        {showAvatarModal && (
          <div className="avatar-modal-overlay glass-overlay" onClick={() => setShowAvatarModal(false)}>
            <div className="avatar-modal-content glass-card animate-pop-in" onClick={(e) => e.stopPropagation()}>
              <h3>Pick Your Style</h3>
              <p className="modal-sub">Select from curated 3D avatar seeds</p>
              <div className="avatar-grid custom-scrollbar">
                {AVAILABLE_SEEDS.map((seed) => (
                  <div 
                    key={seed} 
                    className={`avatar-grid-item ${avatarSeed === seed && !customPfp ? 'active-seed' : ''}`} 
                    onClick={() => {
                      setAvatarSeed(seed);
                      setCustomPfp(null);
                      setCustomPfpFile(null);
                      setShowAvatarModal(false);
                    }}
                  >
                    <img src={`https://api.dicebear.com/7.x/adventurer/svg?seed=${seed}`} alt={seed} />
                  </div>
                ))}
              </div>
              <button type="button" className="modal-close-btn glass-btn" onClick={() => setShowAvatarModal(false)}>Close</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const currentTyping = activeChat ? typingStatus[activeChat.id] : null;
  const activePeerUid = activeChat?.type === 'private'
    ? activeChat.id.split('--').find(uid => uid !== auth.currentUser?.uid)
    : null;
  const activePeerOnline = Boolean(activePeerUid
    && usersList.some(user => user.uid === activePeerUid && user.online));
  const activePeerProfile = activePeerUid
    ? allRegisteredUsers.find(user => user.uid === activePeerUid)
      || usersList.find(user => user.uid === activePeerUid)
    : null;
  const activeLastSeen = activePeerProfile?.lastSeen;
  const headerStatusText = activeChat?.type === 'group'
    ? 'Public Room Channel'
    : currentTyping?.isTyping
      ? `${currentTyping.user || activeChat?.name} is typing...`
      : activePeerOnline
        ? '● Online'
        : activeLastSeen
          ? formatRelativeTime(activeLastSeen, 'Active ')
          : 'Offline';

  return (
    <div className="app-layout" onClick={() => setActiveMenuMsgId(null)}>
      {exitToast && (
        <div style={{
          position: 'fixed',
          bottom: '28px',
          left: '50%',
          transform: 'translateX(-50%)',
          background: 'rgba(30, 30, 36, 0.95)',
          color: '#fff',
          padding: '10px 20px',
          borderRadius: '24px',
          fontSize: '13px',
          fontWeight: '500',
          border: '1px solid rgba(255,255,255,0.12)',
          boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
          zIndex: 999999,
          whiteSpace: 'nowrap'
        }}>
          Press back again to exit
        </div>
      )}
      {pushNotificationAlert && (
        <div style={{
          position: 'fixed',
          top: '20px',
          right: '20px',
          background: '#1e1e24',
          color: '#fff',
          padding: '12px 20px',
          borderRadius: '12px',
          border: '1px solid #3797f0',
          boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
          zIndex: 999999,
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          animation: 'popIn 0.3s ease'
        }}>
          <button
            type="button"
            onClick={openAlertChat}
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              minWidth: 0,
              padding: 0,
              border: 0,
              background: 'transparent',
              color: 'inherit',
              textAlign: 'left',
              cursor: pushNotificationAlert.chatId || pushNotificationAlert.type?.startsWith('FRIEND_') ? 'pointer' : 'default'
            }}
          >
            <span style={{ fontSize: '20px' }}>🔔</span>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#3797f0' }}>
                {pushNotificationAlert.title}
              </span>
              <span style={{ display: 'block', fontSize: '12px', marginTop: '2px', color: '#9ca3af' }}>
                {pushNotificationAlert.message}
              </span>
            </span>
          </button>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={dismissPushAlert}
            style={{
              border: 0,
              padding: '4px 6px',
              background: 'transparent',
              color: '#9ca3af',
              fontSize: '18px',
              cursor: 'pointer'
            }}
          >
            ×
          </button>
        </div>
      )}

      <aside className={`sidebar ${activeChat ? 'hide-mobile' : ''}`}>
        <div className="sidebar-header">
          <div className="sidebar-header-top">
            <h2>Fi-chan Chat</h2>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button className="theme-toggle-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
              <button
                className="theme-toggle-btn"
                onClick={notificationsEnabled ? disableNotifications : () => enableNotifications(true)}
                title={notificationsEnabled ? 'Disable browser notifications' : 'Enable browser notifications'}
              >
                {notificationsEnabled ? '🔔 On' : '🔕 Enable'}
              </button>
            </div>
          </div>
          <div className="user-badge">
            <UploadedMedia mediaUrl={currentUser?.pfp} alt="me" onError={(e) => { e.target.src = 'https://api.dicebear.com/7.x/adventurer/svg?seed=fallback'; }} />
            <span>@{currentUser?.username}</span>
          </div>
          {notificationStatus && <p role="status" style={{ margin: '8px 0 0', fontSize: '12px' }}>{notificationStatus}</p>}
        </div>

        <div className="tab-menu">
          <button className={activeTab === 'rooms' ? 'active' : ''} onClick={() => setActiveTab('rooms')}>👤 Rooms ({groupsList.length + 1})</button>
          <button className={activeTab === 'friends' ? 'active' : ''} onClick={() => setActiveTab('friends')}>👥 Friends ({friendsList.length})</button>
          <button className={activeTab === 'profile' ? 'active' : ''} onClick={() => {
            setActiveTab('profile');
            setEditUsername(currentUser?.username || '');
            setEditBio(currentUser?.bio || '');
            setEditPfp(currentUser?.pfp || '');
            setEditPfpFile(null);
          }}>⚙️ Profile</button>
        </div>

        <div className="tab-content">
          {activeTab === 'rooms' && (
            <div className="list-container animate-fade">
              <button className="create-group-trigger" onClick={() => setShowNewGroupModal(true)}>+ Create New Group</button>
              
              <div 
                className={`chat-item-row ${activeChat?.id === 'global-group' ? 'selected' : ''}`} 
                onClick={() => selectChat({ id: 'global-group', name: 'Global Group', type: 'group' })}
              >
                <div className="avatar-icon bg-gradient">🌐</div>
                <div className="item-details">
                  <h4>Global Chat</h4>
                  <p>Active Session Public Stream</p>
                </div>
              </div>

              {groupsList.filter(g => g.id !== 'global-group').map(group => (
                <div key={group.id} className={`chat-item-row ${activeChat?.id === group.id ? 'selected' : ''}`} onClick={() => selectChat({ id: group.id, name: group.name, type: 'group' })}>
                  <div className="avatar-icon bg-gradient">💬</div>
                  <div className="item-details"><h4>{group.name}</h4><p>{group.description}</p></div>
                </div>
              ))}

              <div 
                className="gift-trigger-card" 
                onClick={() => setShowGiftsSection(true)}
              >
                <div className="gift-badge-icon">🎁</div>
                <div className="gift-card-details">
                  <h4>Gifts Section <span className="sparkle-tag">✨ New</span></h4>
                  <p>Send something special...</p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'friends' && (
            <div className="list-container animate-fade">
              <section className="friend-search-box">
                <h3 className="friend-search-title">Search by permanent User ID</h3>
                <form className="friend-search-form" onSubmit={handleSearchByUserId}>
                  <input
                    className="friend-search-input"
                    type="text"
                    value={searchUserIdInput}
                    onChange={event => setSearchUserIdInput(event.target.value)}
                    placeholder="FC-XXXX-XXXX-XXXX"
                    aria-label="Friend User ID"
                    autoComplete="off"
                  />
                  <button className="friend-request-btn" type="submit" disabled={isSearchingUser}>
                    {isSearchingUser ? 'Searching…' : 'Search'}
                  </button>
                </form>
                {friendFeedback && <p className="friend-search-feedback" role="status">{friendFeedback}</p>}
                {friendDirectoryStatus && <p className="friend-search-feedback" role="status">{friendDirectoryStatus}</p>}
                {searchResultUser && (
                  <div className="friend-request-card">
                    <div className="friend-request-text">
                      <strong>{searchResultUser.username}</strong>
                      <div className="friend-result-id">{searchResultUser.userId}</div>
                    </div>
                    {searchResultUser.isAlreadyFriend ? (
                      <span className="online-tag">Friends ✓</span>
                    ) : searchResultUser.isPendingOut ? (
                      <span className="offline-tag">Requested</span>
                    ) : searchResultUser.isPendingIn ? (
                      <div className="friend-request-actions">
                        <button className="req-accept-btn" type="button" onClick={() => handleRespondFriendRequest(searchResultUser.uid, true)}>Accept</button>
                        <button className="req-decline-btn" type="button" onClick={() => handleRespondFriendRequest(searchResultUser.uid, false)}>Decline</button>
                      </div>
                    ) : (
                      <button
                        className="friend-request-btn"
                        type="button"
                        onClick={() => handleSendFriendRequest(searchResultUser.userId)}
                      >
                        Add Friend
                      </button>
                    )}
                  </div>
                )}
              </section>

              {incomingRequests.length > 0 && (
                <section className="friend-requests-section">
                  <h3 className="friend-section-label">Friend Requests ({incomingRequests.length})</h3>
                  {incomingRequests.map(request => (
                    <div key={request.uid} className="friend-request-card">
                      <div className="friend-request-text">
                        <strong>{request.username || 'Fi-chan user'}</strong>
                      </div>
                      <div className="friend-request-actions">
                        <button className="req-accept-btn" type="button" onClick={() => handleRespondFriendRequest(request.uid, true)}>Accept</button>
                        <button className="req-decline-btn" type="button" onClick={() => handleRespondFriendRequest(request.uid, false)}>Decline</button>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              <h3 className="friend-section-label friend-list-heading">Your Friends ({friendsList.length})</h3>
              {friendsList.length === 0 ? (
                <p className="empty-msg">No friends yet. Search for someone by User ID to send a request.</p>
              ) : friendsList.map(friend => {
                const isOnline = usersList.some(user => user.uid === friend.uid && user.online);
                return (
                  <div
                    key={friend.uid}
                    className="chat-item-row"
                    onClick={() => setShowProfileModal(friend)}
                  >
                    <UploadedMedia
                      as="img"
                      className="avatar-icon"
                      mediaUrl={friend.pfp}
                      alt=""
                      onError={event => { event.target.src = 'https://api.dicebear.com/7.x/adventurer/svg?seed=fallback'; }}
                    />
                    <div className="item-details">
                      <h4>{friend.username || 'Friend'}</h4>
                      <p className={isOnline ? 'online-tag' : 'offline-tag'}>{isOnline ? '● Online' : '○ Offline'}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {activeTab === 'profile' && currentUser && (
            <div className="profile-section animate-fade">
              {isEditingProfile ? (
                <div className="edit-form">
                  <div className="login-avatar-preview-box premium-avatar-wrapper" style={{ margin: '0 auto 12px auto' }}>
                    <UploadedMedia mediaUrl={editPfp || currentUser.pfp} alt="Profile Preview" className="login-live-avatar" onError={(e) => { e.target.src = 'https://api.dicebear.com/7.x/adventurer/svg?seed=fallback'; }} />
                  </div>

                  <div className="avatar-control-buttons" style={{ marginBottom: '12px' }}>
                    <button type="button" className="ctrl-btn shuffle-btn glass-btn" onClick={() => setShowAvatarModal(true)}>
                      🎭 Choose Avatar
                    </button>
                    <label className="ctrl-btn upload-btn glass-btn">
                      📁 Upload Photo
                      <input type="file" accept="image/*" onChange={async (e) => {
                        await handleProfilePhotoUpload(e, setEditPfp, setEditPfpFile);
                      }} style={{ display: 'none' }} />
                    </label>
                  </div>

                  <div className="login-form-group" style={{ marginBottom: '10px', textAlign: 'left' }}>
                    <label className="input-label">Username</label>
                    <input 
                      type="text" 
                      className="premium-input" 
                      value={editUsername} 
                      onChange={e => setEditUsername(e.target.value)} 
                      placeholder="Username" 
                      maxLength={50} 
                    />
                  </div>

                  <div className="login-form-group" style={{ marginBottom: '15px', textAlign: 'left' }}>
                    <label className="input-label">Bio / Status</label>
                    <textarea 
                      className="premium-input textarea-input" 
                      value={editBio} 
                      onChange={e => setEditBio(e.target.value)} 
                      placeholder="Write a cool bio..." 
                      maxLength={100} 
                      rows={2} 
                    />
                  </div>

                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button className="done-btn premium-btn-gradient" style={{ flex: 1, padding: '10px', borderRadius: '8px', border: 'none', cursor: 'pointer', color: '#fff', fontWeight: 'bold' }} onClick={saveProfileEdit}>
                      Save Changes ✨
                    </button>
                    <button className="glass-btn" style={{ padding: '10px 14px', borderRadius: '8px', cursor: 'pointer' }} onClick={() => {
                      setEditPfp(currentUser.pfp);
                      setEditPfpFile(null);
                      setIsEditingProfile(false);
                    }}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="profile-view">
                  <UploadedMedia mediaUrl={currentUser.pfp} alt="profile" className="large-pfp" onError={(e) => { e.target.src = 'https://api.dicebear.com/7.x/adventurer/svg?seed=fallback'; }} />
                  <h3>{currentUser.username}</h3>
                  <p className="bio-text">"{currentUser.bio}"</p>
                  <div className="permanent-id-card">
                    <div className="permanent-id-header">
                      <span>Your User ID</span>
                      <span>Permanent</span>
                    </div>
                    <div className="permanent-id-row">
                      <code className="permanent-id-code">{myUserId || 'Connecting…'}</code>
                      <button type="button" className="copy-id-btn" onClick={handleCopyMyUserId}>
                        {copiedUserId ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <p className="permanent-id-note">This ID stays with your account and cannot be changed.</p>
                    {friendDirectoryStatus && <p className="friend-search-feedback" role="status">{friendDirectoryStatus}</p>}
                  </div>
                  <button className="edit-profile-btn" onClick={() => {
                    setIsEditingProfile(true);
                    setEditUsername(currentUser.username);
                    setEditBio(currentUser.bio);
                    setEditPfp(currentUser.pfp);
                    setEditPfpFile(null);
                  }}>Edit Profile</button>
                  <button className="logout-btn" onClick={handleLogout}>Log Out</button>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      <main
        className={`chat-stream ${!activeChat ? 'hide-mobile' : ''}`}
        style={viewportStyle || undefined}
      >
        {activeChat ? (
          <>
            <div className="chat-header">
              <button className="back-btn-mobile" onClick={() => setActiveChat(null)}>←</button>
              {activeChat.type === 'group' ? (
                <div className="header-avatar group-header-avatar" aria-label="Global Group avatar">🌐</div>
              ) : (
                <UploadedMedia as="img" className="header-avatar" mediaUrl={activeChat.userObj?.pfp || `https://api.dicebear.com/7.x/adventurer/svg?seed=${activeChat.name}`} alt="chat-pfp" onError={(e) => { e.target.src = 'https://api.dicebear.com/7.x/adventurer/svg?seed=fallback'; }} />
              )}
              <div className="header-details">
                <h3>{activeChat.name}</h3>
                <p className={`sub-header-info ${activeChat.type === 'group' || activePeerOnline ? 'is-online' : 'is-offline'}`}>
                  {headerStatusText}
                </p>
              </div>
            </div>

            <div className="chat-messages-box" ref={chatContainerRef}>
              {((messages[activeChat.id] || []).map((msg, index) => {
                const myId = getMyId();
                const isMe = msg.senderId === myId;
                const isAiMessage = msg.senderId === AI_BOT_ID
                  || msg.senderId === 'fi-chan-ai'
                  || msg.isAi
                  || /ai\s*assistant|fi-chan\s*ai/i.test(msg.senderName || '');
                const senderProfile = !isMe && !isAiMessage
                  ? allRegisteredUsers.find(user => user.uid === msg.senderId)
                    || usersList.find(user => user.uid === msg.senderId)
                  : null;
                const totalSeen = Array.isArray(msg.seenBy)
                  && msg.seenBy.some(id => id && id !== myId);
                const isLatestMessage = index === (messages[activeChat.id] || []).length - 1; 

                const msgDateObj = new Date(msg.timestampRaw || Date.now());
                const displayTime = msgDateObj.toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: true
                });
                const displayDate = msgDateObj.toLocaleDateString([], {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric'
                });

                return (
                  <div key={msg.id || index} className={`message-row ${isMe ? 'outgoing' : 'incoming'}`}>
                    <div style={{ display: 'flex', alignItems: 'flex-end', width: '100%', justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
                      {!isMe && (
                        <UploadedMedia
                          mediaUrl={isAiMessage
                            ? AI_BOT.pfp
                            : senderProfile?.pfp || msg.pfp || `https://api.dicebear.com/7.x/adventurer/svg?seed=${msg.senderId}`}
                          alt="user-pfp" 
                          className="message-avatar" 
                          onError={(e) => { e.target.src = 'https://api.dicebear.com/7.x/adventurer/svg?seed=fallback'; }} 
                        />
                      )}
                      <div className="msg-content-wrapper" style={{ position: 'relative' }}>
                        {msg.replyTo && (
                          <div className="reply-preview-in-bubble">
                            <span className="reply-owner">
                              Reply to {/ai\s*assistant|fi-chan\s*ai/i.test(msg.replyTo.senderName || '') ? AI_BOT.name : msg.replyTo.senderName}
                            </span>
                            <p className="reply-body-text">{msg.replyTo.text}</p>
                          </div>
                        )}

                        <div 
                          className="message-text" 
                          style={{ background: isMe ? 'var(--bubble-outgoing)' : 'var(--bubble-incoming)' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMenuMsgId(activeMenuMsgId === msg.id ? null : msg.id);
                          }}
                        >
                          {msg.image && <UploadedMedia mediaUrl={msg.image} alt="Sent attachment" className="chat-shared-image" />}
                          {msg.fileUrl && msg.fileType === 'image' && <UploadedMedia mediaUrl={msg.fileUrl} alt="Sent attachment" className="chat-shared-image" />}
                          {msg.fileUrl && msg.fileType === 'video' && <UploadedMedia as="video" mediaUrl={msg.fileUrl} controls className="chat-shared-video" />}
                          {msg.fileUrl && msg.fileType === 'audio' && <UploadedMedia as="audio" mediaUrl={msg.fileUrl} controls className="chat-shared-audio" />}
                          {msg.fileUrl && msg.fileType === 'file' && (
                            <UploadedMedia as="a" mediaUrl={msg.fileUrl} target="_blank" rel="noreferrer" download={msg.fileName || true}>
                              📎 {msg.fileName || 'Download file'}
                            </UploadedMedia>
                          )}
                          {msg.text && (
                            <p style={{ margin: 0, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>
                              {msg.senderId === AI_BOT_ID ? msg.text.replace(/\*\*/g, '') : msg.text}
                            </p>
                          )}
                          
                          <div className="msg-time-date-container">
                            <span className="msg-date-tag">{displayDate}</span>
                            <span className="msg-time-tag">{displayTime}</span>
                          </div>

                          {msg.isEdited && <span className="edited-marker">(edited)</span>}
                        </div>
                        
                        {msg.reactions && Object.keys(msg.reactions).length > 0 && (
                          <div className={`message-reaction-badge ${isMe ? 'react-outgoing' : 'react-incoming'}`}>
                            {Array.from(new Set(Object.values(msg.reactions))).join('')}
                            {Object.keys(msg.reactions).length > 1 && (
                              <span className="react-count">{Object.keys(msg.reactions).length}</span>
                            )}
                          </div>
                        )}

                        {activeMenuMsgId === msg.id && (
                          <div className={`insta-context-menu ${isMe ? 'align-right' : 'align-left'}`} onClick={(e) => e.stopPropagation()}>
                            <div className="quick-emojis-row">
                              {['❤️', '👍', '😂', '😮', '🔥'].map(emoji => (
                                <span key={emoji} className="emoji-item" onClick={() => handleReaction(msg.id, emoji)}>{emoji}</span>
                              ))}
                            </div>
                            <div className="menu-actions-list">
                              <button onClick={() => {
                                setReplyToMsg(isAiMessage
                                  ? { ...msg, senderName: AI_BOT.name, pfp: AI_BOT.pfp, isAi: true }
                                  : msg);
                                setEditMsg(null);
                                setActiveMenuMsgId(null);
                              }}>↩️ Reply</button>
                              {msg.text && <button onClick={() => executeCopy(msg.text)}>📋 Copy</button>}
                              {isMe && msg.text && <button onClick={() => { setEditMsg(msg); setReplyToMsg(null); updateComposerDraft(msg.text); setActiveMenuMsgId(null); }}>✏️ Edit Message</button>}
                              {isMe && <button className="delete-menu-btn" onClick={() => handleDelete(msg.id)}>🗑️ Delete</button>}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {isMe && isLatestMessage && (
                      <span className="seen-status" style={{ color: totalSeen ? '#0095f6' : '#a3a3a3' }}>
                        {totalSeen
                          ? formatRelativeTime(msg.seenAt || Date.now(), 'Seen ', true)
                          : '✓ Sent'}
                      </span>
                    )}
                  </div>
                );
              }))}

              {currentTyping && currentTyping.isTyping && (
                <div className="typing-indicator-bubble">
                  <span>{currentTyping.user} typing</span>
                  <div className="dots-container"><span className="dot"></span><span className="dot"></span><span className="dot"></span></div>
                </div>
              )}

              {isAiThinking && (
                <div className="typing-indicator-bubble">
                  <span>Fi-chan AI is typing</span>
                  <div className="dots-container"><span className="dot"></span><span className="dot"></span><span className="dot"></span></div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            <button className="smart-scroll-toggle-btn" onClick={toggleScroll}>{scrollDirectionUp ? '↑' : '↓'}</button>

            <ChatInputBox
              actionsRef={composerActionsRef}
              activeChat={activeChat}
              editMsg={editMsg}
              externalDraft={externalDraft}
              isRecording={isRecording}
              recordingTime={recordingTime}
              replyToMsg={replyToMsg}
              showEmojiPicker={showEmojiPicker}
              externalInputRef={messageInputRef}
            />
          </>
        ) : (
          <div className="empty-chat-state">
            <h3>Welcome to Fi-chan Chat Rooms</h3>
            <p>Select an ongoing stream thread or chat room to start talking live.</p>
          </div>
        )}
      </main>

      {showGiftsSection && (
        <Gifts 
          socket={socket}
          currentUserId={getMyId()}
          onClose={() => setShowGiftsSection(false)} 
          onClaimReward={() => setShowGiftsSection(false)}
        />
      )}

      {showMicErrorModal && (
        <div className="modal-overlay">
          <div className="custom-popup-card mic-error-card animate-fade">
            <div className="mic-alert-icon">🎙️⚠️</div>
            <h3>Microphone Access Required</h3>
            <p className="modal-bio">
              Voice messaging setup failed! Please allow microphone access in your browser site permissions settings.
            </p>
            <div className="modal-actions-row">
              <button className="popup-close-btn" onClick={() => setShowMicErrorModal(false)}>Got It</button>
            </div>
          </div>
        </div>
      )}

      {showGamesLobby && (
        <GamesLobby
          onClose={() => setShowGamesLobby(false)}
          onInvite={sendGameInvite}
          onQuickPlay={handleQuickPlay}
        />
      )}

      {showProfileModal && (
        <div className="modal-overlay">
          <div className="custom-popup-card">
            <UploadedMedia mediaUrl={showProfileModal.pfp} alt="" className="modal-pfp" onError={(e) => { e.target.src = 'https://api.dicebear.com/7.x/adventurer/svg?seed=fallback'; }}/>
            <h3>{showProfileModal.username}</h3>
            <p className="modal-bio">"{showProfileModal.bio}"</p>
            <div className="modal-actions-row">
              <button className="popup-msg-btn" onClick={() => {
                const myUid = auth.currentUser?.uid || currentUser?.uid;
                const targetUid = showProfileModal.uid;
                if (!myUid || !targetUid) return alert("User sync issue, please refresh!");

                const generatedPrivateId = [myUid, targetUid].sort().join('--');
                selectChat({ id: generatedPrivateId, name: showProfileModal.username, type: 'private', userObj: showProfileModal });
                setShowProfileModal(null);
              }}>Message Direct</button>
              <button className="popup-close-btn" onClick={() => setShowProfileModal(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {showNewGroupModal && (
        <div className="modal-overlay">
          <div className="custom-popup-card">
            <h3>Launch New Stream Room</h3>
            <input type="text" placeholder="Group Name..." value={newGroupName} onChange={e => setNewGroupName(e.target.value)} />
            <div className="modal-actions-row">
              <button className="popup-msg-btn" onClick={handleCreateGroup}>Create</button>
              <button className="popup-close-btn" onClick={() => setShowNewGroupModal(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
{/* 📩 GAME INVITE POPUP NOTIFICATION */}
{gameInvite && (
  <div className="modal-overlay">
    <div className="custom-popup-card animate-pop-in" style={{ textAlign: 'center' }}>
      <div style={{ fontSize: '40px', marginBottom: '10px' }}>🎮</div>
      <h3>Game Challenge!</h3>
      <p className="modal-bio">
        <strong>@{gameInvite.senderName}</strong> wants to play {gameInvite.gameName || 'a game'} with you!
      </p>
      <div className="modal-actions-row">
        <button className="popup-msg-btn" onClick={handleAcceptInvite}>
          Accept ⚔️
        </button>
        <button className="popup-close-btn" onClick={handleRejectInvite}>
          Decline ✖
        </button>
      </div>
    </div>
  </div>
)}

{/* 🎮 ACTIVE MULTIPLAYER GAME MODAL */}
{gameSession && (
  <GameModal
    socket={socket}
    activeChat={activeChat}
    gameSession={gameSession}
    currentUser={currentUser}
    onClose={() => {
      socket.emit('leave_game', { gameRoomId: gameSession.gameRoomId });
      setGameSession(null);
    }}
  />
)}

      {showAvatarModal && (
        <div className="avatar-modal-overlay glass-overlay" onClick={() => setShowAvatarModal(false)}>
          <div className="avatar-modal-content glass-card animate-pop-in" onClick={(e) => e.stopPropagation()}>
            <h3>Pick Your Style</h3>
            <p className="modal-sub">Select from curated 3D avatar seeds</p>
            <div className="avatar-grid custom-scrollbar">
              {AVAILABLE_SEEDS.map((seed) => (
                <div 
                  key={seed} 
                  className={`avatar-grid-item ${avatarSeed === seed ? 'active-seed' : ''}`} 
                  onClick={() => { 
                    setAvatarSeed(seed); 
                    const selectedAvatarUrl = `https://api.dicebear.com/7.x/adventurer/svg?seed=${seed}`;
                    if (isEditingProfile) {
                      setEditPfp(selectedAvatarUrl);
                      setEditPfpFile(null);
                    }
                    setShowAvatarModal(false); 
                  }}
                >
                  <img src={`https://api.dicebear.com/7.x/adventurer/svg?seed=${seed}`} alt={seed} />
                </div>
              ))}
            </div>
            <button type="button" className="modal-close-btn glass-btn" onClick={() => setShowAvatarModal(false)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;