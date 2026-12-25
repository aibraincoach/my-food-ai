'use client';
import {fetchAs} from '@/lib/auth/fetch-as';
import {storedSessionOwner} from '@/lib/auth/stored-session-owner';
import {unownedPhotoNotice} from './unowned-photo-notice';
import { createClient } from '@/lib/supabase/client';
import {ensurePublicAudienceNotice,showPublicAudienceNotice} from '@/lib/social/public-audience-notice';
import type {MealVisibility} from '@/lib/social/visibility';
import {abortSignals} from '@/lib/cancellation';
import {CaptureFailureError,failureFromResponse,isPhotoPreparationFailure,type CaptureFailure} from './capture-failure';
import type {TileDrinkRequest} from './drink-request';
import {copyEndpoint,type CopyRequest} from './copy-request';

import type {FoodRequest} from './food-request';
import { PostUploadDraft, type PostOptions } from './create';
import { uploadStore, type PublishIntent, type StoredUpload } from './upload-store';
import { UPLOAD_PARK_MS, UPLOAD_GRACE_MS } from '@/lib/media/upload-window';
import type { CapturedLocation } from '@/lib/location/capture';
import { PhotoUploadError, type UploadError } from '@/lib/media/put-with-progress';
import { PackPhotoUpload, JSON_REQUEST_LIMIT_MS,SAVE_REQUEST_LIMIT_MS } from '@/lib/media/pack-photo-upload';
import { reencodeShot } from '@/lib/media/reencode';
import { registerUploadPresence } from './upload-presence';

// One post holds at most eight photos, in the composer and the camera view alike.
export const MAX_SHOTS = 8;
// AGY wording: a failed durable write only guarantees the current screen's copy.
export const PHOTO_STORAGE_FAILED:CaptureFailure = {code:'photoStorageFailed'};
class UploadStorageError extends Error {
    constructor(cause: unknown) { super('Photo storage failed.', {cause}); this.name = 'UploadStorageError'; }
}
const RETAKE_ATTACHMENT_FAILURE:CaptureFailure = {code:'retakeAttachment'};
// A current new-meal draft whose photo record is missing has no meal to retake a photo for.
export const PHOTO_NOT_KEPT:CaptureFailure = {code:'photoNotKept'};
// #684: say only what is true. The photo is kept inside the app, not in the phone's photos.
const ATTACHMENT_UPLOAD_FAILED:CaptureFailure = {code:'attachmentUploadFailed'};
// #684: which step of an added photo failed, and how. No photo data; read by operators with the service key.
export type UploadFailure = { post_id: string; kind: 'attachment'; stage: 'encode' | 'sign' | 'put-original' | 'put-feed' | 'attach'; status: string | null; detail: string | null; bytes: number | null; mime: string | null; user_agent: string | null };
export async function reportUploadFailure(row: UploadFailure): Promise<void> {
    try { const db = createClient(); const owner = (await db.auth.getSession()).data.session?.user.id; if (owner) await db.from('upload_failures').insert({ ...row, user_id: owner }); }
    catch { /* A failure report never changes what the person sees. */ }
}
export interface UploadState {
    operationId: string;
    kind?: "food"|"copy"|"drink";

    removing?: boolean;
    drinkTile?: boolean;
    text?: boolean;
    attachment?: {postId: string; notEaten: boolean};
    photoLost?: boolean;
    lostNotice: boolean;
    failureKind?: 'storage';
    failure?: CaptureFailure;
    uploadId?: string;
    sent: number;
    total: number;
    state: 'uploading' | 'uploaded' | 'failed';
    error?: UploadError;
    previewUrl: string;
    caption: string;
    eatenAt: string;
    posted: boolean;
    postId?: string;
    /** The photo this upload added to a meal, once the server has it. */
    addedMediaId?: string;
}
export interface DraftFields {
    caption: string;
    eatenAt: string | null;
    location: CapturedLocation | null;
    options: PostOptions;
}
type Entry = {
    /** Someone else signed in: off this page, but still stored for its owner. */
    handedBack?: number;
    data: StoredUpload;
    selectedFiles: File[];
    draft: PostUploadDraft;
    previewUrl: string;
    active: Promise<void> | null;
    version: number;
    rerun: boolean;
    deleted: boolean;
    finished: boolean;
    writing: Promise<unknown>;
    attachmentUpload?: PackPhotoUpload;
    addedMediaId?: string;
    noticeAbort?: AbortController;
    /** The person pressed discard. Never cleared: from then on nothing may publish this, whatever fails or is tried again. */
    discarded?: boolean;
    /** A removal being saved. Nothing is published or deleted until that is settled. */
    cancelling?: Promise<void>;
};
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Each mutation is persisted before network work. Only post() permits publication. */
export class UploadManager {
    private entries = new Map<string, Entry>();
    private listeners = new Set<() => void>();
    private ownerId = '';
    private initializing: Promise<void> | null = null;
    constructor(private store = uploadStore, private makeDraft = () => new PostUploadDraft(), private delay = pause, private foodRequest: typeof fetch = (...args) => fetch(...args), private readOwner: () => string | null = storedSessionOwner, private encodeShot = reencodeShot, private report: (row: UploadFailure) => Promise<void> = reportUploadFailure, private beforePublish:(audience:MealVisibility|null,signal?:AbortSignal)=>Promise<unknown>=(audience,signal)=>ensurePublicAudienceNotice(audience,showPublicAudienceNotice,fetch,signal)) { }
    /** Uploads this page let go of when someone else signed in. An open sheet can't stage or post their photos again. */
    private released = new Set<string>();
    /** Saves under way, and how often everything was wiped: a sign-out waits for the first and refuses any later one. */
    private saving = new Set<Promise<void>>();
    private wipes = 0;
    /** A photo was let go because nobody could be shown to own it. True until the person has answered the notice. */
    unowned = () => unownedPhotoNotice.waiting(this.ownerId);
    subscribeUnowned = (changed: () => void) => { const stop = this.subscribe(changed), quiet = unownedPhotoNotice.subscribe(changed); return () => { stop(); quiet(); }; };
    acknowledgeUnowned = () => { unownedPhotoNotice.clear(); this.notify(); };
    /** The signed-in person at this instant. Read again for every action and every send: another window can change who is
     * signed in without this page hearing of it. An unreadable sign-in keeps the last person known. Empty when nobody is. */
    private who(): string {
        const owner = this.readOwner(), replaced = Boolean(this.ownerId);
        if (owner && owner !== this.ownerId) { this.setOwner(owner); if (replaced) void this.initialize(owner); }
        return this.ownerId;
    }
    /** For a screen that finds someone else signed in: everything of the person before leaves this page. */
    noticeSignIn = () => { this.who(); };
    private sendAs(entry: Entry, ...[input, init]: Parameters<typeof fetch>) { return fetchAs(entry.data.ownerId, input, init, this.foodRequest); }
    private signedIn(code: CaptureFailure['code']): string {
        const before = this.ownerId, owner = this.who();
        if (!owner) throw new CaptureFailureError({code} as CaptureFailure);
        // Someone else signed in from another window: what is on this page was picked or typed by the person before.
        if (before && before !== owner) throw new CaptureFailureError({code: 'error_d47c183df99f'});
        return owner;
    }
    /** The only place that changes who is signed in. Everything on this page that isn't theirs goes: another person's
     * upload stays stored for that person, and one without a proven owner is dropped and the person is told. */
    private setOwner(owner: string) {
        if (this.ownerId === owner) return;
        const others = [...this.entries.values()], replaced = Boolean(this.ownerId);
        this.ownerId = owner;
        this.initializing = null;
        for (const entry of others) {
            if (!entry.data.ownerId && entry.data.files.length) unownedPhotoNotice.set(owner);
            // Their saves already under way still finish: that stored copy is what they get back.
            entry.handedBack = entry.data.ownerId && !entry.deleted ? this.wipes : undefined;
            this.release(entry);
        }
        if (replaced || others.length) this.announceRelease();
    }
    private release(entry: Entry) {
        entry.noticeAbort?.abort(); entry.deleted = true;
        if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
        this.entries.delete(entry.data.operationId); this.released.add(entry.data.operationId);
    }
    private announceRelease() { this.notify(); if (typeof window !== 'undefined') window.dispatchEvent(new Event('uploads-released')); }
    /** The door for every action: an entry only while it belongs to the person signed in at this instant. */
    private open(id: string): Entry | undefined { this.who(); return this.mine(id); }
    private holds(entry: Entry) { return this.open(entry.data.operationId) === entry; }
    private mine(id: string): Entry | undefined {
        const entry = this.entries.get(id);
        // Showing reads the sign-in too, so nobody sees another person's photo while this page hasn't heard of the change.
        return entry && !entry.deleted && entry.data.ownerId === this.ownerId && (this.readOwner() || this.ownerId) === this.ownerId ? entry : undefined;
    }
    subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
    private notify(entry?: Entry, event?: string) { for (const listener of this.listeners)
        listener(); if (entry && event && typeof window !== 'undefined')
        window.dispatchEvent(new CustomEvent(event, { detail: this.state(entry) })); }
    private photoLost(entry: Entry) {
        const d = entry.data;
        return Boolean(!d.files.length && (d.photoLost || (d.attachment && d.failure?.code === RETAKE_ATTACHMENT_FAILURE.code)));
    }
    private state(entry: Entry): UploadState { const d = entry.data; const photoLost=this.photoLost(entry); return { operationId: d.operationId, lostNotice: !d.posted && photoLost && !d.lostNoticeSeen, uploadId:d.snapshot?.id, caption: d.caption, eatenAt: d.eatenAt ?? new Date(d.createdAt).toISOString(), previewUrl: entry.previewUrl, sent: d.sent, total: d.total, state: d.state, error: d.error, failure: d.failure, posted: d.posted, ...(d.failureKind==='storage'?{failure:d.failure,failureKind:d.failureKind}:{}), ...(d.attachment?{attachment:d.attachment,failure:d.failure,...(photoLost?{photoLost:true}:{})}:{}), ...((d.food||d.copy||d.drink)?{kind:d.copy?"copy" as const:d.food?"food" as const:"drink" as const,removing:d.cancelRequested,failure:d.failure}:{}), ...(d.drink?{drinkTile:true}:{}), ...(!d.files.length&&!photoLost&&!d.food&&!d.copy&&!d.drink&&!d.attachment?{text:true}:{}), ...(photoLost&&!d.attachment?{photoLost:true,failure:PHOTO_NOT_KEPT}:{}), ...(entry.finished ? { postId: d.resultPostId??d.snapshot?.id } : {}), ...(entry.addedMediaId?{addedMediaId:entry.addedMediaId}:{}) }; }
    private intentFor(entry: Entry, ownerId: string): PublishIntent { const d=entry.data,attachment=d.attachment; return {operationId:d.operationId,ownerId,createdAt:d.createdAt,postId:attachment?.postId??null,notEaten:attachment?.notEaten??false}; }
    private applyIntent(data: StoredUpload, intent: PublishIntent) { data.posted=true; data.ownerId=intent.ownerId; if(intent.postId&&!data.attachment)data.attachment={postId:intent.postId,notEaten:intent.notEaten}; if(data.attachment&&!data.files.length){data.state='failed';data.failure=RETAKE_ATTACHMENT_FAILURE;data.photoLost=true;} }
    private attachmentFromIntent(intent: PublishIntent): StoredUpload { return {operationId:intent.operationId,ownerId:intent.ownerId,createdAt:intent.createdAt,reservedAt:intent.createdAt,caption:intent.notEaten?'Leftovers':'Added photo',eatenAt:null,location:null,options:{},files:[],snapshot:null,posted:true,attachment:{postId:intent.postId!,notEaten:intent.notEaten},state:'failed',failure:RETAKE_ATTACHMENT_FAILURE,photoLost:true,sent:0,total:0}; }

    list = () => [...this.entries.values()].filter(e => this.mine(e.data.operationId)).sort((a, b) => b.data.createdAt - a.data.createdAt).map(e => this.state(e));
    async acknowledgeLost(id: string) {
        const entry = this.open(id);
        if (!entry || !this.state(entry).lostNotice) return;
        await this.persist(entry, {lostNoticeSeen: true});
        if (entry.deleted || entry.data.ownerId !== this.ownerId) return;
        entry.data.lostNoticeSeen = true;
        this.notify();
    }
    fields(id:string):DraftFields|null { const data=this.mine(id)?.data; return data?{caption:data.caption,eatenAt:data.eatenAt,location:data.location,options:{...data.options}}:null; }
    newest() { return [...this.entries.values()].filter(e => this.mine(e.data.operationId) && !e.data.posted && !this.removing(e)).sort((a, b) => b.data.createdAt - a.data.createdAt)[0]?.data ?? null; }
    private attachSnapshot(entry: Entry) { const draft = entry.draft; draft.setOwnerCheck?.(() => this.holds(entry), entry.data.ownerId); draft.setProgress((sent, total) => { if (entry.deleted || entry.draft !== draft)
        return; entry.data.sent = sent; entry.data.total = total; this.notify(entry, 'upload-progress'); }); draft.setSnapshotListener?.(async (snapshot) => { if (entry.deleted || entry.finished || entry.draft !== draft)
        return; entry.data.snapshot = snapshot; await this.persist(entry); }); }
    private make(data: StoredUpload) { const entry: Entry = { data, selectedFiles: [...data.files], draft: this.makeDraft(), previewUrl: data.files[0] ? URL.createObjectURL(data.files[0]) : '', active: null, version: 0, rerun: false, deleted: false, finished: false, writing: Promise.resolve() }; if (data.snapshot)
        entry.draft.restore(data.snapshot); entry.draft.setProgress((sent, total) => { if (entry.deleted)
        return; entry.data.sent = sent; entry.data.total = total; this.notify(entry, 'upload-progress'); }); this.attachSnapshot(entry); return entry; }
    async initialize(ownerId: string) {
        if (this.ownerId === ownerId && this.initializing)
            return this.initializing;
        this.setOwner(ownerId);
        return this.initializing = (async () => {
            const intentById = new Map((await this.store.allIntents()).filter(intent => intent.ownerId === ownerId).map(intent => [intent.operationId, intent]));
            for (const data of await this.store.all()) {
                if (this.ownerId !== ownerId)
                    return;
                // Older versions stored a photo without its owner. Nobody can be shown to own it now.
                if (!data.ownerId) { await this.store.remove(data.operationId); if (data.files.length) unownedPhotoNotice.set(ownerId); this.notify(); continue; }
                if (data.ownerId !== ownerId)
                    continue;
                if (this.entries.has(data.operationId))
                    continue;
                const intent = intentById.get(data.operationId);
                if (intent)
                    this.applyIntent(data, intent);
                const entry = this.make(data);
                this.entries.set(data.operationId, entry); this.released.delete(data.operationId);
                intentById.delete(data.operationId);
                this.notify(entry, 'upload-started');
                if (data.state !== 'failed' && !(data.attachment && !data.files.length))
                    void this.run(entry);
            }
            for (const intent of intentById.values()) {
                if (this.ownerId !== ownerId || !intent.postId || this.entries.has(intent.operationId))
                    continue;
                const entry = this.make(this.attachmentFromIntent(intent));
                this.entries.set(intent.operationId, entry);
                this.notify(entry, 'upload-started');
            }
            this.notify();
        })();
    }
    /** Sign-out: nothing of this person stays, on the page or stored. */
    async clear() {
        this.wipes++;
        for (const entry of [...this.entries.values()]) this.release(entry);
        this.ownerId = ''; this.initializing = null; unownedPhotoNotice.clear();
        this.announceRelease();
        await Promise.all([...this.saving]); await this.store.clear();
    }
    private sameFiles(entry: Entry, files: File[]) { return files.length === entry.data.files.length && files.every((file, index) => file === entry.data.files[index] || file === entry.selectedFiles[index]); }
    stage(files: File[], fields: DraftFields, operationId?: string) {
        const ownerId = this.who();
        if (operationId && this.released.has(operationId)) return operationId;
        let entry = operationId ? this.mine(operationId) : undefined;
        if(entry?.finished)return entry.data.operationId;
        // A discarded draft waiting for its removal is never used again.
        if(entry&&this.removing(entry))entry=undefined;
        if (!entry) {
            const id = crypto.randomUUID();
            const now = Date.now();
            entry = this.make({ operationId: id, ownerId, createdAt: now, reservedAt: now, timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone, ...fields, files: [...files], snapshot: null, posted: false, state: 'uploading', sent: 0, total: files.reduce((sum, file) => sum + file.size, 0) });
            this.entries.set(id, entry);
        }
        else if (!this.sameFiles(entry, files)) {
            entry.data.files = files.map(file => { const index = entry!.selectedFiles.indexOf(file); return index < 0 ? file : entry!.data.files[index]; });
            entry.selectedFiles = [...files];
            entry.data.failureKind = undefined;
            entry.data.failure = undefined;
            entry.data.snapshot = null;
            entry.data.reservedAt = Date.now();
            entry.draft = this.makeDraft();
            entry.draft.setProgress((sent, total) => { entry!.data.sent = sent; entry!.data.total = total; this.notify(entry, 'upload-progress'); });
            if (entry.previewUrl)
                URL.revokeObjectURL(entry.previewUrl);
            entry.previewUrl = files[0] ? URL.createObjectURL(files[0]) : '';
            entry.version++;
        }
        this.attachSnapshot(entry);
        Object.assign(entry.data, fields);
        // Composer effects also restage the same files when fields change.
        // Only Try again (or selecting new files above) clears a storage failure.
        if (entry.data.failureKind === 'storage') { this.notify(entry, 'upload-failed'); return entry.data.operationId; }
        entry.data.state = 'uploading';
        entry.data.failure = undefined;
        entry.data.error = undefined;
        this.notify(entry, 'upload-started');
        void this.run(entry);
        return entry.data.operationId;
    }
    update(id: string, fields: Partial<DraftFields>) { const entry = this.open(id); if (!entry || entry.finished)
        return; Object.assign(entry.data, fields); void this.persist(entry).catch(() => { /* Storage failure is announced by persist. */ }); this.notify(entry, 'upload-progress'); }
    private persist(entry: Entry, fields: Partial<StoredUpload> = {}) { if (!entry.data.ownerId) return Promise.resolve(); // Kept on this page only: another account on this browser could pick it up.
        const snapshot = { ...entry.data, ...fields, files: [...entry.data.files] }, selected = snapshot.files, draft = entry.draft, wipes = this.wipes; const writing = entry.writing.catch(() => { }).then(() => { if (wipes === this.wipes && (!entry.deleted || entry.handedBack === wipes) && !entry.finished) {
        // A queued caption write must not undo an acknowledgment that just committed.
        if (entry.data.lostNoticeSeen) snapshot.lostNoticeSeen = true;
        if (entry.data.failureKind === 'storage') throw new UploadStorageError('Storage retry requires a user action.');
        return this.store.put(snapshot).then(() => {
            if (entry.draft === draft && entry.data.files.length === selected.length && entry.data.files.every((file, index) => file === selected[index]) && snapshot.files.some((file, index) => file !== selected[index])) {
                entry.data.files = snapshot.files;
                draft.retainFiles(selected, snapshot.files);
            }
        }); } }).catch(error => {
            if (!entry.data.files.length || this.photoLost(entry) || (error as Error)?.name === 'NotReadableError') throw error;
            entry.data.failureKind = 'storage';
            entry.data.failure = PHOTO_STORAGE_FAILED;
            entry.data.state = 'failed';
            this.notify(entry, 'upload-failed');
            throw new UploadStorageError(error);
        }); entry.writing = writing;
        const settled = writing.catch(() => { }).finally(() => this.saving.delete(settled)); this.saving.add(settled);
        return writing; }
    /** Close only after the owner selection/files are durable, then publish in
     * the background. The same operation survives reload and a lost response. */
    async postFood(food: FoodRequest, label: string, files: File[] = [], stagedId?: string) {
        food={...food};
        const ownerId=this.signedIn('error_59ce9fa6e753');
        if(stagedId&&this.released.has(stagedId))throw new CaptureFailureError({code:'error_d47c183df99f'});
        let entry=stagedId?this.mine(stagedId):undefined;
        if(entry&&(entry.finished||entry.data.posted||this.removing(entry)||!this.sameFiles(entry,files)))entry=undefined;
        if(!entry){
            const now=Date.now(),id=crypto.randomUUID();
            entry=this.make({operationId:id,ownerId,createdAt:now,reservedAt:now,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,caption:label,eatenAt:food.eaten_at,location:null,options:{},files:[...files],snapshot:null,posted:true,food,state:'uploading',sent:0,total:'photo' in food?0:files.reduce((sum,file)=>sum+file.size,0)});
            this.entries.set(id,entry);
        }else{
            Object.assign(entry.data,{food,caption:label,eatenAt:food.eaten_at,posted:true,state:'uploading',failure:undefined,failureKind:undefined});
        }
        await this.persist(entry);
        if(entry.deleted||entry.data.ownerId!==this.ownerId)throw new CaptureFailureError({code:'error_d47c183df99f'});
        this.notify(entry,'upload-started');
        if(entry.active)entry.rerun=true;
        void this.run(entry);
        return entry.data.operationId;
    }
    async postCaption(caption:string,eatenAt:string){
        const ownerId=this.signedIn('error_844d05ae458e');
        const now=Date.now(),id=crypto.randomUUID();
        const entry=this.make({operationId:id,ownerId,createdAt:now,reservedAt:now,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,caption,eatenAt,location:null,options:{},files:[],snapshot:null,posted:true,state:'uploading',sent:0,total:0});
        this.entries.set(id,entry);try{await this.persist(entry);}catch(error){entry.deleted=true;this.entries.delete(id);throw error;}
        if(entry.deleted||entry.data.ownerId!==this.ownerId)throw new CaptureFailureError({code:'error_57b18a509a0e'});
        this.notify(entry,'upload-started');void this.run(entry);return id;
    }
    async postDrink(drink:TileDrinkRequest,label:string){
        drink={...drink};
        const ownerId=this.signedIn('error_8b51f31b2473');
        const now=Date.now(),id=crypto.randomUUID();
        const entry=this.make({operationId:id,ownerId,createdAt:now,reservedAt:now,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,caption:label,eatenAt:drink.eaten_at,location:null,options:{},files:[],snapshot:null,posted:true,drink,state:'uploading',sent:0,total:0});
        this.entries.set(id,entry);await this.persist(entry);
        if(entry.deleted||entry.data.ownerId!==this.ownerId)throw new CaptureFailureError({code:'error_9809bfd89146'});
        this.notify(entry,'upload-started');void this.run(entry);return id;
    }
    async discardDrink(id:string){const entry=this.open(id);if(entry?.data.drink)await this.cancel(entry);}
    /** A removal counts only once it is stored. A failed save deletes nothing and publishes nothing until the person tries again. */
    private cancel(entry:Entry):Promise<void>{
        if(entry.deleted||entry.finished)return Promise.resolve();
        if(entry.cancelling)return entry.cancelling;
        entry.discarded=true;
        const save=async()=>{
            entry.data.state='uploading';entry.data.failure=undefined;entry.data.failureKind=undefined;
            try{await this.persist(entry,{cancelRequested:true});entry.data.cancelRequested=true;}
            catch{entry.data.state='failed';entry.data.failure={code:'removalStorageFailed'};}
            entry.cancelling=undefined;
            if(entry.deleted||entry.data.ownerId!==this.ownerId)return;
            if(!entry.data.cancelRequested){this.notify(entry,'upload-failed');return;}
            this.notify(entry,'upload-progress');if(entry.active)entry.rerun=true;void this.run(entry);
        };
        entry.cancelling=save();entry.noticeAbort?.abort();
        return entry.cancelling;
    }
    /** The person asked to remove this: it must not go out, whether or not that could be saved yet. */
    private removing(entry:Entry){return Boolean(entry.discarded||entry.data.cancelRequested);}
    private async settledRemoval(entry:Entry){await entry.cancelling;return Boolean(entry.data.cancelRequested);}
    async postCopy(copy:CopyRequest,label:string) {
        copy={...copy};
        const ownerId=this.signedIn('error_2c1ec80621be');
        const now=Date.now(),id=crypto.randomUUID();
        const entry=this.make({operationId:id,ownerId,createdAt:now,reservedAt:now,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,caption:label,eatenAt:copy.eatenAt,location:null,options:{},files:[],snapshot:null,posted:true,copy,state:'uploading',sent:0,total:0});
        this.entries.set(id,entry);
        this.notify(entry,'upload-started');
        try{await this.persist(entry);}catch{entry.data.state='failed';entry.data.failure={code:'copyStorageFailed'};this.notify(entry,'upload-failed');return id;}
        if(entry.deleted||entry.data.ownerId!==this.ownerId)throw new CaptureFailureError({code:'error_4b1e7a70ff3a'});
        void this.run(entry);return id;
    }

    /** The sheet closes once publish intent is durable; photo bytes and upload follow. */
    async postAttachment(file: File, attachment: {postId: string; notEaten: boolean}): Promise<string> {
        const owner = this.signedIn('error_7e10bf2e4306');
        const now=Date.now(),id=crypto.randomUUID();
        const entry=this.make({operationId:id,ownerId:owner,createdAt:now,reservedAt:now,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,caption:attachment.notEaten?'Leftovers':'Added photo',eatenAt:null,location:null,options:{},files:[file],snapshot:null,posted:true,attachment:{...attachment},state:'uploading',sent:0,total:file.size});
        this.entries.set(id,entry);
        this.notify(entry,'upload-started');
        try{await this.store.putIntent(this.intentFor(entry,owner));}catch{
            await this.remove(id);
            throw new CaptureFailureError({code:'error_5d8e81ab8a75'});
        }
        if(entry.deleted||this.ownerId!==owner)throw new CaptureFailureError({code:'error_3288af35d828'});
        void this.persist(entry);
        void this.run(entry);
        return id;
    }
    private async submitAttachment(entry:Entry):Promise<{postId:string}> {
        const d=entry.data,attachment=d.attachment!;
        if(!d.attachmentPhoto){
            entry.attachmentUpload??=new PackPhotoUpload(this.encodeShot,(...args)=>{if(!this.holds(entry))throw new CaptureFailureError({code:'error_3288af35d828'});return this.sendAs(entry,...args);});
            // #970: a photo that never reached storage says so; the chip shows d.failure beside Try again.
            try{d.attachmentPhoto=await entry.attachmentUpload.prepare(d.files[0]);}
            catch(error){
                const failure=error as {stage?:UploadFailure['stage'];status?:string;name?:string;message?:string};
                if(this.holds(entry))void this.report({post_id:attachment.postId,kind:'attachment',stage:failure.stage??'encode',status:failure.status??null,detail:`${failure.name??'Error'}: ${failure.message??''}`.slice(0,300),bytes:d.files[0]?.size??null,mime:d.files[0]?.type||null,user_agent:typeof navigator==='undefined'?null:navigator.userAgent.slice(0,300)});
                // #684: a kept photo that can no longer be read cannot be sent by any retry; ask for it again.
                if(failure.name==='NotReadableError'){d.files=[];d.photoLost=true;d.failure=RETAKE_ATTACHMENT_FAILURE;await this.persist(entry).catch(()=>{});}
                else if(isPhotoPreparationFailure(error))d.failure=error.failure;
                else d.failure=ATTACHMENT_UPLOAD_FAILED;
                throw error;
            }
        }
        // Persist before attach: the server deduplicates by this stage path, even after a lost response/reload.
        await this.persist(entry);
        if(!this.holds(entry)||this.removing(entry))throw new CaptureFailureError({code:'error_3288af35d828'});
        const response=await this.sendAs(entry,`/api/posts/${attachment.postId}/media`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({photo:d.attachmentPhoto,not_eaten:attachment.notEaten}),signal:abortSignals.timeout(SAVE_REQUEST_LIMIT_MS)});
        const result=await response.json().catch(()=>null) as {post_id?:string;media_id?:string;error?:string;code?:string}|null;
        if(!response.ok&&result?.code==='attachment_stage_expired'){
            // Only the server can prove the old reservation cannot complete.
            // A lost response or a transient failure must keep its original path.
            d.attachmentPhoto=undefined;entry.attachmentUpload=undefined;
            await this.persist(entry);
        }
        if(!response.ok||!result?.post_id){d.failure=failureFromResponse(result);if(this.holds(entry))void this.report({post_id:attachment.postId,kind:'attachment',stage:'attach',status:String(response.status),detail:String(result?.code??d.failure.code).slice(0,300),bytes:d.files[0]?.size??null,mime:d.files[0]?.type||null,user_agent:typeof navigator==='undefined'?null:navigator.userAgent.slice(0,300)});throw new CaptureFailureError(d.failure);}
        entry.addedMediaId=result.media_id;
        return {postId:result.post_id};
    }

    /** Acknowledge only an owner-bound recoverable draft, or confirmed publication.
     * Upload work keeps running when the durable acknowledgement fails. */
    async post(id: string): Promise<boolean> {
        const owner = this.who(), entry = this.mine(id);
        if (!entry || !owner) return false;
        if (entry.finished) return Boolean(entry.data.resultPostId);
        if (this.removing(entry)) return false;
        entry.data.posted = true;
        this.notify(entry, 'upload-started');
        if (entry.active)
            entry.rerun = true;
        void this.run(entry);
        try {
            await this.store.putIntent(this.intentFor(entry, owner));
            void this.persist(entry).catch(() => { /* Storage failure is announced by persist. */ });
            return this.mine(id) === entry;
        } catch {
            return this.mine(id) === entry && entry.finished && Boolean(entry.data.resultPostId);
        }
    }
    async discardFood(id:string){const entry=this.open(id);if(entry?.data.food||entry?.data.copy)await this.cancel(entry);}
    discardCopy(id:string){return this.discardFood(id);}
    retry(id: string) { const entry = this.open(id); if (!entry || entry.finished || this.photoLost(entry))
        return;
        // After a discard that could not be kept, trying again means removing it.
        if(this.removing(entry)&&!entry.data.cancelRequested){void (entry.data.food||entry.data.copy||entry.data.drink?this.cancel(entry):this.remove(id)).catch(()=>{});return;}
        entry.data.state = 'uploading'; entry.data.error = undefined; entry.data.failure=undefined; entry.data.failureKind=undefined; this.notify(entry, 'upload-progress'); if(entry.active)entry.rerun=true; void this.run(entry); }
    online = () => { for (const entry of this.entries.values())
        if (entry.data.state === 'failed' && entry.data.failureKind !== 'storage' && !this.photoLost(entry) && (!this.removing(entry) || entry.data.cancelRequested))
            this.retry(entry.data.operationId); };
    async remove(id: string) { const entry = this.open(id); if (!entry)
        return; entry.noticeAbort?.abort();entry.discarded = true;entry.deleted = true; this.entries.delete(id); try { await entry.writing.catch(() => { }); await this.store.remove(id); }
        catch (error) { if (entry.data.ownerId === this.ownerId && !this.released.has(id)) { entry.deleted = false; this.entries.set(id, entry); if (entry.data.posted && !entry.finished) { entry.data.state = 'failed'; entry.data.failure = {code:'removalStorageFailed'}; this.notify(entry, 'upload-failed'); } } throw error; }
        if (entry.previewUrl)
        URL.revokeObjectURL(entry.previewUrl); this.notify(); if (typeof window !== 'undefined')
        window.dispatchEvent(new CustomEvent('upload-deleted', { detail: { operationId: id } })); }
    private run(entry: Entry): Promise<void> {
        if (entry.active)
            return entry.active;
        const task = this.process(entry);
        entry.active = task;
        const settled = () => { entry.active = null; const rerun = entry.rerun; entry.rerun = false; if (!entry.deleted && !entry.finished && (rerun || (entry.data.posted && entry.data.state === 'uploaded')))
            void this.run(entry); };
        void task.then(settled, settled);
        return task;
    }
    private async submitFood(entry: Entry): Promise<{postId:string}> {
        const d=entry.data;
        const prepared=Boolean(d.food&&'photo' in d.food);
        const photo=prepared?null:d.files.length?d.snapshot?.images[0]:null;
        if(d.files.length&&!prepared&&(!photo||!d.snapshot))throw new CaptureFailureError({code:'error_65467f9f76fc'});
        const response=await this.sendAs(entry,'/api/posts/food',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...d.food,time_zone:d.timeZone,operation_id:d.operationId,owner_id:d.ownerId,...(photo&&d.snapshot?{photo:{path:this.ownerId+'/'+d.snapshot.id+'/0.jpg',width:photo.width,height:photo.height}}:{})}),signal:abortSignals.timeout(JSON_REQUEST_LIMIT_MS)});
        const result=await response.json().catch(()=>null) as {post_id?:string;error?:string}|null;
        if(!response.ok||!result?.post_id){
            d.failure=failureFromResponse(result);
            throw new CaptureFailureError(d.failure);
        }
        return {postId:result.post_id};
    }
    private async submitDrink(entry:Entry):Promise<{postId:string}>{
        const d=entry.data,tile=d.drink!;
        const endpoint='/api/intake/post';
        const response=await this.sendAs(entry,endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...tile,time_zone:d.timeZone,operation_id:d.operationId,owner_id:d.ownerId}),signal:abortSignals.timeout(JSON_REQUEST_LIMIT_MS)});
        const result=await response.json().catch(()=>null) as {post_id?:string;error?:string}|null;
        if(!response.ok||!result?.post_id){d.failure=failureFromResponse(result);throw new CaptureFailureError(d.failure);}
        return{postId:result.post_id};
    }
    private async submitCopy(entry:Entry):Promise<{postId:string}> {
        const d=entry.data,copy=d.copy!;
        const response=await this.sendAs(entry,copyEndpoint(copy),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation_id:d.operationId,owner_id:d.ownerId,eaten_at:copy.eatenAt,time_zone:d.timeZone}),signal:abortSignals.timeout(JSON_REQUEST_LIMIT_MS)});
        const result=await response.json().catch(()=>null) as {postId?:string;post_id?:string;error?:string}|null;
        const postId=result?.postId??result?.post_id;
        if(!response.ok||!postId){d.failure=failureFromResponse(result);throw new CaptureFailureError(d.failure);}
        return {postId};

    }
    private async process(entry: Entry) {
        try {
            if(this.removing(entry)&&!await this.settledRemoval(entry))return;
            const owner = this.who();
            if (this.mine(entry.data.operationId) !== entry) return;
            // Nobody is known: the photo stays on this page, unsent, and the person can try again.
            if (!owner) { entry.data.failure = {code:'error_7e10bf2e4306'}; throw new CaptureFailureError(entry.data.failure); }
            if (entry.data.attachment && !entry.data.files.length)
                return;
            await this.persist(entry);
            if (entry.deleted || this.who() !== owner || entry.data.ownerId !== owner)
                return;
            if((entry.data.food||entry.data.copy||entry.data.drink)&&entry.data.cancelRequested){
                const response=await this.sendAs(entry,entry.data.copy?copyEndpoint(entry.data.copy):entry.data.drink?'/api/intake/post':'/api/posts/food',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation_id:entry.data.operationId,owner_id:entry.data.ownerId,...(entry.data.copy?{eaten_at:entry.data.copy.eatenAt}:{})}),signal:abortSignals.timeout(JSON_REQUEST_LIMIT_MS)});

                const body=await response.json().catch(()=>null) as {post_id?:string;error?:string}|null;
                if(!response.ok){entry.data.failure=failureFromResponse(body);throw new CaptureFailureError(entry.data.failure);}
                if(entry.deleted)return;
                await this.remove(entry.data.operationId);
                if(body?.post_id&&typeof window!=='undefined')window.dispatchEvent(new CustomEvent('post-deleted',{detail:{id:body.post_id}}));
                return;
            }
            for (let attempt = 0; attempt < 3; attempt++) {
                if (!this.holds(entry)) return;
                if (this.removing(entry)) { entry.rerun = await this.settledRemoval(entry); return; }
                const version = entry.version;
                try {
                    if (Date.now() - entry.data.reservedAt > UPLOAD_PARK_MS + UPLOAD_GRACE_MS && !entry.data.publishStarted) {
                        entry.draft = this.makeDraft();
                        entry.draft.setProgress((sent, total) => { entry.data.sent = sent; entry.data.total = total; this.notify(entry, 'upload-progress'); });
                        entry.data.snapshot = null;
                        entry.data.reservedAt = Date.now();
                        this.attachSnapshot(entry);
                    }
                    const d = entry.data;
                    if (d.files.length&&!d.attachment&&!(d.food&&'photo' in d.food))
                        await entry.draft.stage(d.caption, d.files, d.location, d.eatenAt, {...d.options,time_zone:d.timeZone});
                    if (entry.deleted)
                        return;
                    d.snapshot = await entry.draft.snapshot();
                    await this.persist(entry);
                    if (entry.deleted)
                        return;
                    if (version !== entry.version) {
                        entry.rerun = true;
                        return;
                    }
                    if (!d.posted) {
                        d.state = 'uploaded';
                        d.sent = d.total;
                        await this.persist(entry);
                        this.notify(entry, 'upload-progress');
                        return;
                    }
                    // Durable intent is already saved. Gate only a new publication; retries
                    // reconciling an attempted write and cancellation never wait for a notice.
                    const publicationAudience = () => d.food||d.copy||d.drink ? null : d.options?.audience??null;
                    const audience = publicationAudience();
                    const newPublication = !d.publishStarted || (d.publishAudience!==undefined && d.publishAudience!==audience);
                    if (!d.attachment && newPublication) {
                        const cancellation = new AbortController();
                        entry.noticeAbort = cancellation;
                        try { await this.beforePublish(audience,cancellation.signal); }
                        catch {
                            if(entry.deleted||this.who()!==owner||d.ownerId!==owner)return;
                            if(this.removing(entry)){entry.rerun=await this.settledRemoval(entry);return;}
                            d.failure={code:'publicAudienceNoticeUnavailable'};
                            throw new CaptureFailureError(d.failure);
                        } finally { if(entry.noticeAbort===cancellation)entry.noticeAbort=undefined; }
                        if(entry.deleted||entry.finished||this.who()!==owner||d.ownerId!==owner)return;
                        if(this.removing(entry)){entry.rerun=await this.settledRemoval(entry);return;}
                        if(entry.version!==version||publicationAudience()!==audience){entry.rerun=true;return;}
                    }
                    // Re-reserve in submit to commit the latest caption/time/options, but each acknowledged PUT is skipped.
                    d.publishStarted = true;
                    if(newPublication)d.publishAudience = audience;
                    await this.persist(entry);
                    if (entry.deleted || this.who()!==owner || d.ownerId!==owner)
                        return;
                    if(this.removing(entry) || entry.version!==version || publicationAudience()!==audience){
                        const removing=this.removing(entry),removed=await this.settledRemoval(entry);
                        if(newPublication){d.publishStarted=false;if(!removing||removed)await this.persist(entry);}
                        entry.rerun=!removing||removed;return;
                    }
                    const result = d.attachment?await this.submitAttachment(entry):d.copy?await this.submitCopy(entry):d.food ? await this.submitFood(entry) : (d.drink)?await this.submitDrink(entry):await entry.draft.submit(d.caption, d.files, d.location, d.eatenAt, d.files.length ? 'photo' : 'text', {...d.options,time_zone:d.timeZone});

                    if (entry.deleted)
                        return;
                    if((d.copy||d.drink||d.food)&&await this.settledRemoval(entry)){d.resultPostId=result.postId;await this.persist(entry);entry.rerun=true;return;}
                    d.snapshot = await entry.draft.snapshot();
                    entry.finished = true;
                    d.resultPostId=result.postId;
                    d.state = 'uploaded';
                    d.sent = d.total;
                    await entry.writing.catch(() => { });
                    await this.store.remove(d.operationId);
                    this.notify(entry, 'upload-finished');
                    if (typeof window !== 'undefined')
                        window.dispatchEvent(new CustomEvent('post-created', { detail: { id: result.postId } }));
                    return;
                }
                catch (error) {
                    // Refused because someone else signed in: their page lets it go now, and it stays stored for its owner as it was.
                    this.who();
                    if (entry.deleted)
                        return;
                    if (version !== entry.version) {
                        entry.rerun = true;
                        return;
                    }
                    if(isPhotoPreparationFailure(error)){entry.data.failure=error.failure;throw error;}
                    if(error instanceof CaptureFailureError&&(error.failure.code==='captureZoneRequired'||error.failure.code==='publicAudienceNoticeUnavailable')){entry.data.failure=error.failure;throw error;}
                    if (error instanceof UploadStorageError || this.photoLost(entry) || (error as Error)?.name === 'NotReadableError') throw error;
                    // A selection failure is visible immediately; only an explicit retry may resend its receipt.
                    if (entry.data.food || entry.data.copy || entry.data.drink) {
                        entry.data.error = 'no_response';
                        throw error;
                    }
                    if (attempt < 2) {
                        await this.delay(attempt === 0 ? 2000 : 6000);
                        continue;
                    }
                    entry.data.error = error instanceof PhotoUploadError ? error.code : (typeof navigator !== 'undefined' && !navigator.onLine ? 'dropped' : 'no_response');
                    throw error;
                }
            }
        }
        catch (error) {
            // Someone else may have signed in meanwhile: then it isn't a failure of theirs, and it stays stored for its owner as it was.
            this.who();
            if (entry.deleted)
                return;
            // A photo the browser can no longer read fails while its bytes are kept, before the encoder runs.
            if (entry.data.attachment && !this.photoLost(entry) && (error as Error)?.name === 'NotReadableError') {
                const d=entry.data,file=d.files[0];
                if(this.holds(entry))void this.report({post_id:d.attachment!.postId,kind:'attachment',stage:'encode',status:null,detail:`NotReadableError: ${(error as Error).message}`.slice(0,300),bytes:file?.size??null,mime:file?.type||null,user_agent:typeof navigator==='undefined'?null:navigator.userAgent.slice(0,300)});
                d.files=[];d.photoLost=true;d.failure=RETAKE_ATTACHMENT_FAILURE;
            }
            // Ordinary photo errors already displayed this generic line on base.
            // Persist its code too, so a restored failure has no implicit wording path.
            entry.data.failure ??= {code:entry.data.error==='dropped'?'the_connection_dropped':entry.data.error==='too_large'?'the_photo_is_too_large':'serverFailed'};
            entry.data.state = 'failed';
            if (!(error instanceof UploadStorageError)) {
                try {
                    entry.data.snapshot = await entry.draft.snapshot();
                    await this.persist(entry);
                }
                catch {
                    if (entry.data.files.length && !this.photoLost(entry)) {
                        entry.data.failureKind = 'storage';
                        entry.data.failure = PHOTO_STORAGE_FAILED;
                    }
                }
            }
            this.notify(entry, 'upload-failed');
        }
    }
}
export const uploadManager = new UploadManager();
registerUploadPresence(() => uploadManager.list().some(upload => !upload.postId));
