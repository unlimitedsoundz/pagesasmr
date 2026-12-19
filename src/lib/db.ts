import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import {
  Profile,
  Submission,
  SubmissionVersion,
  EarningsLedgerEntry,
  PayoutRequest,
  NotificationItem,
  AuditEvent,
  PlatformSettings,
  SubmissionStatus,
  ContentCategory,
  PaymentMethodType,
  GuidelineSample,
  PayoutStatus,
  PayoutItemStatus,
  PlatformMembership,
  ChatMessage,
  Referral,
  StorageProvider,
  UploadStatus,
  ProcessingStatus,
  BannedEntry,
  Testimonial,
} from '@/types';
import { supabaseAdmin } from './supabase';
import { sendNotificationEmail } from './email';
import { getLocalCurrency, formatLocalFx, AFRICAN_MOBILE_MONEY_COUNTRIES } from './currency';
import { isUserBlacklisted, isEmailBlacklisted, isBankAccountBlacklisted } from './blacklist';
import {
  PLATFORM_ID,
  RATE_PER_VIDEO_USD,
  MIN_PAYOUT_VIDEOS,
  MIN_PAYOUT_AMOUNT_USD,
  MIN_VIDEO_DURATION_SECONDS,
  MAX_UPLOAD_SIZE_BYTES,
  ADMIN_NOTIFICATION_EMAIL,
  ADMIN_NOTIFICATION_EMAILS,
} from './constants';

export function ensureUuid(id?: string): string {
  if (id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return id;
  }
  return crypto.randomUUID();
}

interface DatabaseData {
  profiles: Profile[];
  platform_memberships: PlatformMembership[];
  submissions: Submission[];
  submission_versions: SubmissionVersion[];
  earnings_ledger: EarningsLedgerEntry[];
  payout_requests: PayoutRequest[];
  notifications: NotificationItem[];
  audit_events: AuditEvent[];
  settings: PlatformSettings;
  guideline_samples: GuidelineSample[];
  chat_messages: ChatMessage[];
  referrals?: Referral[];
  deleted_creator_ids?: string[];
  banned_ips?: string[];
  banned_devices?: string[];
  banned_entries?: BannedEntry[];
  testimonials?: Testimonial[];
}

const APP_DATA_DIR = path.resolve(__dirname, '../../data');
const DATA_DIR = fs.existsSync(APP_DATA_DIR) ? APP_DATA_DIR : path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'database.json');
const TMP_DATA_DIR = path.join(os.tmpdir(), 'asmr_pages_data');
const TMP_DB_FILE = path.join(TMP_DATA_DIR, 'database.json');

const DEFAULT_SETTINGS: PlatformSettings = {
  rate_per_video_usd: RATE_PER_VIDEO_USD,
  min_payout_videos: MIN_PAYOUT_VIDEOS,
  min_duration_seconds: MIN_VIDEO_DURATION_SECONDS,
  max_upload_size_bytes: MAX_UPLOAD_SIZE_BYTES,
};

function getInitialSeedData(): DatabaseData {
  const adminId = 'a0000000-0000-4000-8000-000000000001';
  const unlymitedAdminId = '694d15ea-ff2c-43ff-967d-80b7817534a8';
  const opheliaAdminId = 'c0000000-0000-4000-8000-000000000001';

  const profiles: Profile[] = [
    {
      id: adminId,
      email: 'admin@pinkroom.online',
      display_name: 'Platform Operations Admin',
      role: 'ADMIN',
      country: 'United States',
      preferred_category: 'PAGE_TURNING',
      is_adult_confirmed: true,
      created_at: new Date().toISOString(),
    },
    {
      id: unlymitedAdminId,
      email: 'unlymitedsoundz@gmail.com',
      display_name: 'Unlymited Soundz',
      role: 'ADMIN',
      country: 'Nigeria',
      preferred_category: 'PAGE_TURNING',
      is_adult_confirmed: true,
      created_at: new Date().toISOString(),
    },
    {
      id: opheliaAdminId,
      email: 'opheliaadeleke@gmail.com',
      display_name: 'Ophelia Adeleke',
      role: 'ADMIN',
      country: 'Nigeria',
      preferred_category: 'PAGE_TURNING',
      is_adult_confirmed: true,
      password: 'Chichichi21#',
      created_at: new Date().toISOString(),
    },
  ];

  const platform_memberships: PlatformMembership[] = [
    {
      id: ensureUuid(),
      user_id: adminId,
      platform_id: PLATFORM_ID,
      role: 'ADMIN',
      terms_agreed: true,
      terms_agreed_at: new Date().toISOString(),
      terms_signature: 'Platform Operations Admin',
      created_at: new Date().toISOString(),
    },
    {
      id: ensureUuid(),
      user_id: unlymitedAdminId,
      platform_id: PLATFORM_ID,
      role: 'ADMIN',
      terms_agreed: true,
      terms_agreed_at: new Date().toISOString(),
      terms_signature: 'Unlymited Soundz',
      created_at: new Date().toISOString(),
    },
    {
      id: ensureUuid(),
      user_id: opheliaAdminId,
      platform_id: PLATFORM_ID,
      role: 'ADMIN',
      terms_agreed: true,
      terms_agreed_at: new Date().toISOString(),
      terms_signature: 'Ophelia Adeleke',
      created_at: new Date().toISOString(),
    },
  ];

  const guideline_samples: GuidelineSample[] = [];

  return {
    profiles,
    platform_memberships,
    submissions: [],
    submission_versions: [],
    earnings_ledger: [],
    payout_requests: [],
    notifications: [],
    audit_events: [
      {
        id: ensureUuid(),
        platform_id: PLATFORM_ID,
        actor_id: unlymitedAdminId,
        actor_name: 'Unlymited Soundz',
        action: 'PAGE_TURNING_PLATFORM_INITIALIZED',
        target_type: 'SYSTEM',
        target_id: PLATFORM_ID,
        details: { status: 'READY', domain: 'pages.pinkroom.online' },
        created_at: new Date().toISOString(),
      },
    ],
    settings: DEFAULT_SETTINGS,
    guideline_samples,
    chat_messages: [],
    testimonials: [],
  };
}

class PagesDatabaseService {
  private data: DatabaseData;

  constructor() {
    this.ensureDataDir();
    this.data = this.readFromDisk();
    this.syncFromSupabase().catch((err) => {
      console.warn('[Pages DB] Initial Supabase sync warning:', err);
    });
  }

  public reload(): void {
    const diskData = this.readFromDisk();
    if (!this.data) {
      this.data = diskData;
      return;
    }
    this.data.referrals = diskData.referrals || [];
    this.data.notifications = diskData.notifications || [];
    this.data.platform_memberships = diskData.platform_memberships || [];
    this.data.settings = diskData.settings || this.data.settings || DEFAULT_SETTINGS;
    this.data.testimonials = diskData.testimonials || [];
    this.data.deleted_creator_ids = diskData.deleted_creator_ids || this.data.deleted_creator_ids || [];

    // Refresh and merge payout_requests from disk, only preserving in-memory requests if their creator profile exists
    const diskPayoutMap = new Map((diskData.payout_requests || []).map((p) => [p.id, p]));
    const memProfiles = new Map((this.data.profiles || []).map((p) => [p.id, p]));
    for (const memP of (this.data.payout_requests || [])) {
      if (!diskPayoutMap.has(memP.id)) {
        const creator = memProfiles.get(memP.creator_id);
        if (creator && !this.data.deleted_creator_ids?.includes(memP.creator_id)) {
          diskPayoutMap.set(memP.id, memP);
        }
      } else {
        const dp = diskPayoutMap.get(memP.id)!;
        diskPayoutMap.set(memP.id, { ...dp, ...memP });
      }
    }
    this.data.payout_requests = Array.from(diskPayoutMap.values());

    // Refresh and merge earnings_ledger from disk, preserving in-memory entries
    const diskLedgerMap = new Map((diskData.earnings_ledger || []).map((l) => [l.id, l]));
    for (const memL of (this.data.earnings_ledger || [])) {
      if (!diskLedgerMap.has(memL.id)) {
        if (memProfiles.has(memL.creator_id)) {
          diskLedgerMap.set(memL.id, memL);
        }
      }
    }
    this.data.earnings_ledger = Array.from(diskLedgerMap.values());

    // Refresh and merge chat_messages from disk so concurrent requests/workers immediately see new messages
    if (diskData.chat_messages) {
      const diskMsgMap = new Map(diskData.chat_messages.map((m) => [m.id, m]));
      for (const memMsg of (this.data.chat_messages || [])) {
        if (!diskMsgMap.has(memMsg.id)) {
          diskMsgMap.set(memMsg.id, memMsg);
        } else {
          // If in-memory state has already marked this message as read, preserve it
          const diskMsg = diskMsgMap.get(memMsg.id);
          if (memMsg.is_read && diskMsg && !diskMsg.is_read) {
            diskMsg.is_read = true;
          }
        }
      }
      this.data.chat_messages = Array.from(diskMsgMap.values());
    }

    const deletedSet = new Set(this.data.deleted_creator_ids || []);
    const memProfilesMap = new Map(this.data.profiles.map((p) => [p.id, p]));
    const diskProfileIds = new Set<string>();
    this.data.profiles = (diskData.profiles || [])
      .filter((dp) => !deletedSet.has(dp.id) && !deletedSet.has(dp.email.toLowerCase()))
      .map((dp) => {
        diskProfileIds.add(dp.id);
        const mem = memProfilesMap.get(dp.id);
        return mem ? { ...dp, ...mem } : dp;
      });
    // Also preserve in-memory profiles that haven't been flushed to disk yet
    for (const [id, memProf] of memProfilesMap.entries()) {
      if (!diskProfileIds.has(id) && !deletedSet.has(id) && !deletedSet.has(memProf.email?.toLowerCase())) {
        this.data.profiles.push(memProf);
      }
    }

    const existingSubIds = new Set(this.data.submissions.map((s) => s.id));
    for (const sub of diskData.submissions) {
      if (!existingSubIds.has(sub.id)) {
        this.data.submissions.push(sub);
      }
    }
  }

  private async fetchAllSupabaseRows(
    table: string,
    configureQuery?: (q: any) => any
  ): Promise<{ data: any[] | null; error: any }> {
    const pageSize = 1000;
    let from = 0;
    const all: any[] = [];
    while (true) {
      let query = supabaseAdmin.from(table).select('*');
      if (configureQuery) {
        query = configureQuery(query);
      }
      const { data, error } = await query.range(from, from + pageSize - 1);
      if (error) {
        return { data: all.length > 0 ? all : null, error };
      }
      if (!data || data.length === 0) break;
      all.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return { data: all, error: null };
  }

  public async syncFromSupabase(): Promise<void> {
    try {
      try {
        const { data: delRow } = await supabaseAdmin.from('platform_settings').select('value').eq('key', 'deleted_creator_ids').maybeSingle();
        if (delRow?.value && Array.isArray(delRow.value)) {
          if (!this.data.deleted_creator_ids) this.data.deleted_creator_ids = [];
          for (const item of delRow.value) {
            if (!this.data.deleted_creator_ids.includes(item)) {
              this.data.deleted_creator_ids.push(item);
            }
          }
        }
      } catch {}

      const deletedIds = new Set(this.data.deleted_creator_ids || []);

      // 1. Sync Profiles (shared across platforms)
      const { data: profiles, error: pErr } = await this.fetchAllSupabaseRows('profiles');
      if (!pErr && profiles) {
        for (const sp of profiles) {
          if (deletedIds.has(sp.id) || deletedIds.has(sp.email?.toLowerCase())) {
            Promise.resolve(
              supabaseAdmin.from('profiles').delete().or(`id.eq.${sp.id},email.eq.${sp.email?.toLowerCase()}`)
            ).catch(() => {});
            continue;
          }
          const existingIdx = this.data.profiles.findIndex(
            (p) => p.id === sp.id || p.email.toLowerCase() === sp.email.toLowerCase()
          );
          const existingProfile = existingIdx !== -1 ? this.data.profiles[existingIdx] : undefined;

          // Resolve payment_method: check Supabase column, then Supabase payment_details, then existing profile
          const resolvedPaymentMethod =
            (sp.payment_method as any) ||
            (sp.payment_details?.payment_method as any) ||
            (sp.payment_details?.method as any) ||
            existingProfile?.payment_method ||
            undefined;

          // Resolve payment_details: do NOT wipe existing profile payment_details if Supabase has empty/missing details
          const spHasDetails = sp.payment_details && typeof sp.payment_details === 'object' && Object.keys(sp.payment_details).length > 0;
          const existingDetails = existingProfile?.payment_details || {};
          const resolvedPaymentDetails = spHasDetails
            ? { ...existingDetails, ...sp.payment_details }
            : { ...existingDetails };

          if (resolvedPaymentMethod && !resolvedPaymentDetails.payment_method) {
            resolvedPaymentDetails.payment_method = resolvedPaymentMethod;
            resolvedPaymentDetails.method = resolvedPaymentMethod;
          }

          const isBanned =
            isUserBlacklisted(sp.id) ||
            isEmailBlacklisted(sp.email) ||
            Boolean(existingProfile?.is_banned) ||
            Boolean(sp.is_banned) ||
            Boolean(sp.payment_details?.is_banned) ||
            isBankAccountBlacklisted(resolvedPaymentDetails?.account_number) ||
            isBankAccountBlacklisted(resolvedPaymentDetails?.accountNumber) ||
            isBankAccountBlacklisted(resolvedPaymentDetails?.nigerian_account_number) ||
            isBankAccountBlacklisted(resolvedPaymentDetails?.nigerianAccountNumber);

          if (isBanned && resolvedPaymentDetails) {
            resolvedPaymentDetails.is_banned = true;
            resolvedPaymentDetails.banned_at =
              sp.banned_at || sp.payment_details?.banned_at || existingProfile?.banned_at || new Date().toISOString();
            resolvedPaymentDetails.ban_reason =
              sp.ban_reason || sp.payment_details?.ban_reason || existingProfile?.ban_reason || 'Permanent platform ban';
          } else if (!isBanned && resolvedPaymentDetails) {
            delete (resolvedPaymentDetails as any).is_banned;
            delete (resolvedPaymentDetails as any).banned_at;
            delete (resolvedPaymentDetails as any).ban_reason;
          }

          const resolvedSampleStatus = isBanned
            ? 'REJECTED'
            : ((existingProfile && !existingProfile.is_banned && existingProfile.sample_status === 'APPROVED')
                ? 'APPROVED'
                : (sp.sample_status || 'NOT_SUBMITTED'));

          const mappedProfile: Profile = {
            id: sp.id,
            email: sp.email,
            referral_code: (sp.payment_details?.referral_code || existingProfile?.referral_code || undefined) as string | undefined,
            referred_by_id: (sp.payment_details?.referred_by_id || existingProfile?.referred_by_id || undefined) as string | undefined,
            display_name: sp.display_name,
            role: sp.role as any,
            country: sp.country,
            is_adult_confirmed: sp.is_adult_confirmed,
            payment_method: resolvedPaymentMethod as any,
            payment_details: resolvedPaymentDetails,
            avatar_url: sp.avatar_url || undefined,
            bio: sp.bio || undefined,
            date_of_birth: sp.date_of_birth || undefined,
            password: sp.password || undefined,
            preferred_category: sp.preferred_category || 'PAGE_TURNING',
            sample_status: resolvedSampleStatus,
            sample_submission_id: sp.sample_submission_id || undefined,
            sample_review_notes: sp.sample_review_notes || undefined,
            agreement_signed: Boolean(sp.agreement_signed),
            agreement_signed_at: sp.agreement_signed_at || undefined,
            agreement_signature_name: sp.agreement_signature_name || undefined,
            is_banned: isBanned,
            banned_at: isBanned
              ? (sp.banned_at || sp.payment_details?.banned_at || existingProfile?.banned_at || new Date().toISOString())
              : undefined,
            ban_reason: isBanned
              ? (sp.ban_reason || sp.payment_details?.ban_reason || existingProfile?.ban_reason || 'Permanent platform ban')
              : undefined,
            created_at: sp.created_at || new Date().toISOString(),
          };
          if (existingIdx !== -1) {
            this.data.profiles[existingIdx] = { ...this.data.profiles[existingIdx], ...mappedProfile };
          } else {
            this.data.profiles.push(mappedProfile);
          }
        }
      }

      // 2. Sync Platform Memberships for pinkroom_pages
      const { data: memberships, error: mErr } = await supabaseAdmin
        .from('platform_memberships')
        .select('*')
        .eq('platform_id', PLATFORM_ID);
      if (!mErr && memberships) {
        const supaMemIds = new Set(memberships.map((m: any) => m.id));
        const preservedMemberships = (this.data.platform_memberships || []).filter(
          (m) => !supaMemIds.has(m.id)
        );
        const mappedMemberships = memberships.map((m: any) => ({
          id: m.id,
          user_id: m.user_id,
          platform_id: m.platform_id,
          role: m.role,
          terms_agreed: Boolean(m.terms_agreed),
          terms_agreed_at: m.terms_agreed_at,
          terms_signature: m.terms_signature,
          created_at: m.created_at,
        }));
        this.data.platform_memberships = [...preservedMemberships, ...mappedMemberships];
      }

      // 3. Sync Submissions for pinkroom_pages (strict platform isolation + page turning)
      const { data: subs, error: sErr } = await supabaseAdmin
        .from('submissions')
        .select('*')
        .or(`platform_id.eq.${PLATFORM_ID},category.eq.PAGE_TURNING`);
      if (!sErr && subs) {
        for (const ss of subs) {
          const existingIdx = this.data.submissions.findIndex((s) => s.id === ss.id);
          const creator = this.data.profiles.find((p) => p.id === ss.creator_id);
          const isSample = Boolean(ss.is_sample);
          const mappedSub: Submission = {
            id: ss.id,
            platform_id: PLATFORM_ID,
            creator_id: ss.creator_id,
            creator_name: creator?.display_name || (existingIdx !== -1 ? this.data.submissions[existingIdx].creator_name : undefined),
            creator_email: creator?.email || (existingIdx !== -1 ? this.data.submissions[existingIdx].creator_email : undefined),
            title: ss.title,
            category: ss.category || 'PAGE_TURNING',
            duration_seconds: Number(ss.duration_seconds),
            file_url: ss.file_url,
            file_name: ss.file_name,
            file_size_bytes: Number(ss.file_size_bytes),
            status: (ss.status || 'SUBMITTED').toString().toUpperCase() as SubmissionStatus,
            storage_provider: (ss.storage_provider || (ss.file_url && (ss.file_url.includes('/api/videos/') || ss.file_url.includes('media.pinkroom.online')) ? 'hostinger' : 'supabase')) as any,
            storage_key: ss.storage_key || ss.file_url,
            upload_id: ss.upload_id || undefined,
            original_filename: ss.original_filename || ss.file_name,
            detected_mime_type: ss.detected_mime_type || undefined,
            verified_duration_seconds: ss.verified_duration_seconds ? Number(ss.verified_duration_seconds) : Number(ss.duration_seconds),
            upload_status: ss.upload_status || 'COMPLETED',
            processing_status: ss.processing_status || 'READY',
            preview_file_key: ss.preview_file_key || undefined,
            preview_url: ss.preview_url || undefined,
            failure_reason: ss.failure_reason || undefined,
            upload_completed_at: ss.upload_completed_at || ss.created_at,
            processing_completed_at: ss.processing_completed_at || ss.created_at,
            agreed_rate_usd: isSample ? (ss.status === 'APPROVED' ? Number(ss.agreed_rate_usd || 1.0) : 0) : Number(ss.agreed_rate_usd ?? (ss.is_not_faceless ? 50 : RATE_PER_VIDEO_USD)),
            is_not_faceless: Boolean(ss.is_not_faceless),
            payout_status: (ss.payout_status as PayoutItemStatus) || 'UNPAID',
            payout_id: ss.payout_id || undefined,
            notes: ss.notes || undefined,
            rejection_reason: ss.rejection_reason || undefined,
            revision_notes: ss.revision_notes || undefined,
            version_number: ss.version_number || 1,
            parent_submission_id: ss.parent_submission_id || undefined,
            created_at: ss.created_at || new Date().toISOString(),
            updated_at: ss.updated_at || new Date().toISOString(),
          };
          if (existingIdx !== -1) {
            const existing = this.data.submissions[existingIdx];
            const localUpdated = existing.updated_at ? new Date(existing.updated_at).getTime() : 0;
            const remoteUpdated = ss.updated_at ? new Date(ss.updated_at).getTime() : 0;
            if (existing.version_number && Number(existing.version_number) > Number(ss.version_number)) {
              mappedSub.version_number = existing.version_number;
              mappedSub.file_url = existing.file_url || mappedSub.file_url;
              mappedSub.file_name = existing.file_name || mappedSub.file_name;
              mappedSub.file_size_bytes = existing.file_size_bytes || mappedSub.file_size_bytes;
              mappedSub.duration_seconds = existing.duration_seconds || mappedSub.duration_seconds;
              mappedSub.notes = existing.notes || mappedSub.notes;
            }
            if (localUpdated > remoteUpdated) {
              mappedSub.status = existing.status;
              mappedSub.revision_notes = existing.revision_notes || mappedSub.revision_notes;
              mappedSub.rejection_reason = existing.rejection_reason || mappedSub.rejection_reason;
            }
            this.data.submissions[existingIdx] = { ...this.data.submissions[existingIdx], ...mappedSub };
          } else {
            this.data.submissions.push(mappedSub);
          }
        }
      }

      // 3.5. Sync Submission Versions (Revisions) from Supabase
      const { data: versions, error: vErr } = await supabaseAdmin
        .from('submission_versions')
        .select('*');
      if (!vErr && versions) {
        if (!this.data.submission_versions) this.data.submission_versions = [];
        for (const sv of versions) {
          const existingIdx = this.data.submission_versions.findIndex((v) => v.id === sv.id);
          const mappedVer: SubmissionVersion = {
            id: sv.id,
            submission_id: sv.submission_id,
            version_number: Number(sv.version_number) || 1,
            file_url: sv.file_url,
            file_name: `Revision v${sv.version_number}.mp4`,
            file_size_bytes: 0,
            duration_seconds: Number(sv.duration_seconds) || 0,
            notes: sv.notes || undefined,
            created_at: sv.created_at || new Date().toISOString(),
          };
          if (existingIdx !== -1) {
            this.data.submission_versions[existingIdx] = { ...this.data.submission_versions[existingIdx], ...mappedVer };
          } else {
            this.data.submission_versions.push(mappedVer);
          }
        }
      }

      // 4. Sync Payout Requests for pinkroom_pages ONLY
      const { data: payouts, error: payErr } = await supabaseAdmin
        .from('payout_requests')
        .select('*')
        .eq('platform_id', PLATFORM_ID);
      if (!payErr && payouts) {
        const supabasePayoutIds = new Set(payouts.map((pr) => pr.id));
        this.data.payout_requests = this.data.payout_requests.filter((p) => supabasePayoutIds.has(p.id));

        for (const pr of payouts) {
          const existingIdx = this.data.payout_requests.findIndex((p) => p.id === pr.id);
          const mappedPayout: PayoutRequest = {
            id: pr.id,
            platform_id: PLATFORM_ID,
            creator_id: pr.creator_id,
            creator_name: pr.creator_name || 'Creator',
            creator_email: pr.creator_email || '',
            amount_usd: Number(pr.amount_usd),
            video_count: pr.video_count,
            status: pr.status as PayoutStatus,
            payment_method: pr.payment_method as PaymentMethodType,
            payment_destination: pr.payment_destination,
            submission_ids: pr.submission_ids || [],
            failure_reason: pr.failure_reason || undefined,
            payment_reference: pr.payment_reference || undefined,
            requested_at: pr.requested_at || new Date().toISOString(),
            processed_at: pr.processed_at || undefined,
          };
          if (existingIdx !== -1) {
            this.data.payout_requests[existingIdx] = mappedPayout;
          } else {
            this.data.payout_requests.push(mappedPayout);
          }
        }
      }

      // 5. Sync Earnings Ledger for pinkroom_pages ONLY
      const { data: ledger, error: ledgErr } = await supabaseAdmin
        .from('earnings_ledger')
        .select('*')
        .eq('platform_id', PLATFORM_ID);
      if (!ledgErr && ledger) {
        this.data.earnings_ledger = ledger.map((l: any) => ({
          id: l.id,
          platform_id: PLATFORM_ID,
          creator_id: l.creator_id,
          submission_id: l.submission_id || undefined,
          payout_id: l.payout_id || undefined,
          type: l.type,
          amount_usd: Number(l.amount_usd),
          description: l.description,
          created_at: l.created_at,
        }));
      }

      // 6. Sync Guideline Samples for pinkroom_pages ONLY
      const { data: gSamples, error: gErr } = await supabaseAdmin
        .from('guideline_samples')
        .select('*')
        .or(`platform_id.eq.${PLATFORM_ID},category.eq.PAGE_TURNING`);
      if (!gErr && gSamples && gSamples.length > 0) {
        if (!this.data.guideline_samples) this.data.guideline_samples = [];
        for (const gs of gSamples) {
          const existingIdx = this.data.guideline_samples.findIndex((g) => g.id === gs.id);
          const mappedSample: GuidelineSample = {
            id: gs.id,
            platform_id: PLATFORM_ID,
            title: gs.title || 'Official Sample Guideline',
            description: gs.description || '',
            video_url: gs.video_url,
            file_name: gs.file_name || 'admin_guideline_reference.mp4',
            duration_seconds: Number(gs.duration_seconds) || 180,
            category: 'PAGE_TURNING',
            uploaded_by: gs.uploaded_by || undefined,
            created_at: gs.created_at || new Date().toISOString(),
          };
          if (existingIdx !== -1) {
            this.data.guideline_samples[existingIdx] = mappedSample;
          } else {
            this.data.guideline_samples.push(mappedSample);
          }
        }
      }

      // 7. Live sync Platform Referrals
      await this.syncReferralsFromSupabase();

      // 7. Live sync Chat Messages — only for pinkroom_pages creators
      // Build list of creator IDs belonging to this platform
      const pagesCreatorIds = new Set(
        this.data.platform_memberships
          .filter((m) => m.platform_id === PLATFORM_ID && m.role === 'CREATOR')
          .map((m) => m.user_id)
      );
      // Also include creators who have submissions on this platform
      this.data.submissions
        .filter((s) => s.platform_id === PLATFORM_ID)
        .forEach((s) => pagesCreatorIds.add(s.creator_id));

      // 4. Live sync Chat Messages for pinkroom_pages ONLY - safely merge, never wipe out local
      try {
        const { data: chats, error: cErr } = await supabaseAdmin
          .from('chat_messages')
          .select('*')
          .eq('platform_id', PLATFORM_ID)
          .order('created_at', { ascending: true });
        if (!cErr && chats && chats.length > 0) {
          if (!this.data.chat_messages) this.data.chat_messages = [];
          const existingMap = new Map(this.data.chat_messages.map((m) => [m.id, m]));
          let chatSyncChanged = false;
          for (const c of chats) {
            const mappedMsg: ChatMessage = {
              id: c.id,
              platform_id: PLATFORM_ID,
              creator_id: c.creator_id,
              sender_id: c.sender_id,
              sender_name: c.sender_name,
              sender_role: c.sender_role as 'CREATOR' | 'ADMIN',
              message: c.message,
              is_read: Boolean(c.is_read),
              created_at: c.created_at,
            };
            const existing = existingMap.get(c.id);
            if (existing) {
              if (c.is_read && !existing.is_read) {
                existing.is_read = true;
                chatSyncChanged = true;
              }
            } else {
              this.data.chat_messages.push(mappedMsg);
              existingMap.set(c.id, mappedMsg);
              chatSyncChanged = true;
            }
          }
          if (chatSyncChanged) {
            this.save();
          }
        }
      } catch (chatSyncErr) {
        console.warn('[Pages DB] Chat Supabase sync warning:', chatSyncErr);
      }

      // 8. Live sync Notifications for pinkroom_pages
      try {
        const { data: notifs, error: nErr } = await supabaseAdmin
          .from('notifications')
          .select('*')
          .eq('platform_id', PLATFORM_ID)
          .order('created_at', { ascending: false })
          .limit(200);
        if (!nErr && notifs && notifs.length > 0) {
          if (!this.data.notifications) this.data.notifications = [];
          const existingIds = new Set(this.data.notifications.map((n) => n.id));
          for (const n of notifs) {
            if (!existingIds.has(n.id)) {
              this.data.notifications.push({
                id: n.id,
                user_id: n.user_id,
                platform_id: PLATFORM_ID,
                title: n.title,
                message: n.message,
                type: n.type,
                link: n.link || undefined,
                is_read: Boolean(n.is_read),
                created_at: n.created_at,
              });
              existingIds.add(n.id);
            }
          }
        }
      } catch (notifSyncErr) {
        console.warn('[Pages DB] Notifications Supabase sync warning:', notifSyncErr);
      }

      // 9. Live sync Testimonials from platform_settings (shared across platforms)
      await this.syncTestimonialsFromSupabase();

      this.save();
    } catch (err) {
      console.warn('[Pages DB] Supabase live sync exception:', err);
    }
  }

  private ensureDataDir() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
    } catch { }
  }

  private readFromDisk(): DatabaseData {
    try {
      let targetFile = DB_FILE;
      if (!fs.existsSync(DB_FILE) && fs.existsSync(TMP_DB_FILE)) {
        targetFile = TMP_DB_FILE;
      }
      if (fs.existsSync(targetFile)) {
        const raw = fs.readFileSync(targetFile, 'utf-8');
        const parsed: DatabaseData = JSON.parse(raw);
        if (parsed.profiles) {
          const seen = new Set<string>();
          parsed.profiles = parsed.profiles.filter((p) => {
            if (seen.has(p.id)) return false;
            seen.add(p.id);
            return (
              !p.email?.includes('creator.io') &&
              !p.email?.includes('test_') &&
              !p.email?.includes('example.com') &&
              !p.display_name?.includes('Test')
            );
          });
        }
        if (parsed.submissions) {
          parsed.submissions = parsed.submissions.filter((s) => {
            return (
              !s.title?.includes('Unlocked Full Video') &&
              !s.title?.includes('Cancel Test Video') &&
              !s.title?.includes('Qualified Video') &&
              !s.creator_email?.includes('creator.io') &&
              !s.creator_email?.includes('test_') &&
              !s.creator_name?.includes('Test')
            );
          });
          // Keep submissions that belong to page-turning platform or page turning category
          parsed.submissions = parsed.submissions.filter((s) =>
            !s.platform_id || s.platform_id === PLATFORM_ID || s.category === 'PAGE_TURNING'
          );
        }
        // Filter chat messages to only those belonging to pinkroom_pages
        const pagesMemberIds = new Set<string>([
          ...(parsed.platform_memberships || [])
            .filter((m) => m.platform_id === PLATFORM_ID && m.role === 'CREATOR')
            .map((m) => m.user_id),
          ...(parsed.submissions || [])
            .filter((s) => s.platform_id === PLATFORM_ID)
            .map((s) => s.creator_id),
        ]);
        if (parsed.chat_messages) {
          parsed.chat_messages = parsed.chat_messages.filter((m) =>
            m.platform_id === PLATFORM_ID || pagesMemberIds.has(m.creator_id)
          );
        } else {
          parsed.chat_messages = [];
        }
        if (parsed.payout_requests) {
          parsed.payout_requests = parsed.payout_requests.filter(
            (p) =>
              p.payment_reference !== 'WIRE-US-9823411' &&
              !p.creator_name?.includes('Test Rules ASMRtist') &&
              !p.creator_name?.includes('Cancel Test Creator') &&
              !p.creator_name?.includes('Audition New Creator') &&
              !p.creator_name?.includes('Chat Support Creator') &&
              !p.creator_email?.includes('creator.io') &&
              !p.creator_email?.includes('test_')
          );
        }
        return parsed;
      }
    } catch (err) {
      console.warn('[Pages DB] Read error, falling back to seeds:', err);
    }
    const seed = getInitialSeedData();
    this.writeToDisk(seed);
    return seed;
  }

  private writeToDisk(data: DatabaseData): void {
    try {
      this.ensureDataDir();
      const tmpPath = `${DB_FILE}.tmp.${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, DB_FILE);
    } catch (err) {
      try {
        if (!fs.existsSync(TMP_DATA_DIR)) {
          fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
        }
        const tmpPath = `${TMP_DB_FILE}.tmp.${Date.now()}`;
        fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
        fs.renameSync(tmpPath, TMP_DB_FILE);
      } catch (tmpErr) {
        console.warn('[Pages DB] In-memory write only:', tmpErr);
      }
    }
  }

  public save(): void {
    this.writeToDisk(this.data);
  }

  // ==========================================
  // PROFILE & MEMBERSHIP METHODS
  // ==========================================
  getProfiles(role?: 'ADMIN' | 'CREATOR'): Profile[] {
    this.reload();
    if (role) {
      return this.data.profiles.filter((p) => p.role === role);
    }
    return this.data.profiles;
  }

  getPlatformCreators(): Profile[] {
    this.reload();
    const subs = this.data.submissions.filter((s) => s.platform_id === PLATFORM_ID);
    const validCreatorIds = new Set([
      ...this.data.platform_memberships
        .filter((m) => m.platform_id === PLATFORM_ID && m.role === 'CREATOR')
        .map((m) => m.user_id),
      ...subs.map((s) => s.creator_id),
    ]);

    return this.data.profiles.filter((p) => {
      if (p.role !== 'CREATOR') return false;
      return validCreatorIds.has(p.id) || p.preferred_category === 'PAGE_TURNING' || p.preferred_category === 'BOTH';
    });
  }

  getProfileById(id: string): Profile | undefined {
    this.reload();
    const targetId = id === '0e96974f-e960-4222-89b7-cd7b4635b619' ? '6fa5553a-6f4e-4097-83e2-480e55a69eb8' : id;
    return this.data.profiles.find((p) => p.id === targetId || p.id === id);
  }

  /**
   * Auto-remove creators who registered but never submitted an audition sample
   * within the given time window (default: 48 hours / 172_800_000 ms).
   * Removes from: profiles, platform_memberships, notifications.
   * Also propagates deletes to Supabase.
   */
  async removeStaleCreators(olderThanMs = 86_400_000): Promise<{ removed: number; emails: string[] }> {
    this.reload();
    const cutoff = Date.now() - olderThanMs;
    const removed: string[] = [];

    const stale = this.getPlatformCreators().filter((p) => {
      // Must have no sample submission of any kind
      const hasSample = this.data.submissions.some(
        (s) => s.creator_id === p.id && s.is_sample
      );
      if (hasSample) return false;
      // sample_status must still be NOT_SUBMITTED (or missing)
      if (p.sample_status && p.sample_status !== 'NOT_SUBMITTED') return false;
      if (olderThanMs > 0) {
        const joinedAt = p.created_at ? new Date(p.created_at).getTime() : 0;
        if (joinedAt === 0 || joinedAt >= cutoff) return false;
      }
      return true;
    });

    if (stale.length === 0) return { removed: 0, emails: [] };

    const staleIds = new Set(stale.map((p) => p.id));
    const staleEmails = stale.map((p) => p.email);

    // Remove from local data
    this.data.profiles = this.data.profiles.filter((p) => !staleIds.has(p.id));
    this.data.platform_memberships = this.data.platform_memberships.filter(
      (m) => !staleIds.has(m.user_id)
    );
    this.data.notifications = this.data.notifications.filter(
      (n) => !staleIds.has(n.user_id)
    );
    this.save();

    // Propagate to Supabase (best-effort)
    for (const id of staleIds) {
      removed.push(id);
      try {
        await supabaseAdmin.from('platform_memberships').delete().eq('user_id', id);
        await supabaseAdmin.from('notifications').delete().eq('user_id', id);
        await supabaseAdmin.from('chat_messages').delete().or(`creator_id.eq.${id},sender_id.eq.${id}`);
        await supabaseAdmin.from('profiles').delete().eq('id', id);
        try {
          await supabaseAdmin.auth.admin.deleteUser(id);
        } catch { }
      } catch (e) {
        console.warn('[Pages DB] removeStaleCreators Supabase delete warning:', e);
      }
    }

    console.log(`[Pages DB] Removed ${removed.length} stale creator(s):`, staleEmails);
    return { removed: removed.length, emails: staleEmails };
  }

  /**
   * Remove a specific creator account by ID (admin or user self-deletion).
   */
  async removeCreatorById(creatorId: string): Promise<boolean> {
    this.reload();
    const profile = this.data.profiles.find((p) => p.id === creatorId);
    if (!profile) return false;

    // 1. Record tombstone
    if (!this.data.deleted_creator_ids) this.data.deleted_creator_ids = [];
    if (!this.data.deleted_creator_ids.includes(creatorId)) {
      this.data.deleted_creator_ids.push(creatorId);
    }
    if (profile.email && !this.data.deleted_creator_ids.includes(profile.email.toLowerCase())) {
      this.data.deleted_creator_ids.push(profile.email.toLowerCase());
    }

    const cleanEmail = profile.email.toLowerCase();
    this.data.profiles = this.data.profiles.filter((p) => p.id !== creatorId && p.email.toLowerCase() !== cleanEmail);
    this.data.platform_memberships = this.data.platform_memberships.filter(
      (m) => m.user_id !== creatorId
    );
    this.data.notifications = (this.data.notifications || []).filter(
      (n) => n.user_id !== creatorId
    );
    this.data.chat_messages = (this.data.chat_messages || []).filter(
      (m) => m.creator_id !== creatorId && m.sender_id !== creatorId
    );
    this.data.submissions = (this.data.submissions || []).filter((s) => s.creator_id !== creatorId);
    this.data.payout_requests = (this.data.payout_requests || []).filter((pr) => pr.creator_id !== creatorId);
    this.data.earnings_ledger = (this.data.earnings_ledger || []).filter((e) => e.creator_id !== creatorId);
    this.save();

    try {
      await supabaseAdmin.from('platform_memberships').delete().eq('user_id', creatorId);
      await supabaseAdmin.from('notifications').delete().eq('user_id', creatorId);
      await supabaseAdmin.from('chat_messages').delete().or(`creator_id.eq.${creatorId},sender_id.eq.${creatorId}`);
      await supabaseAdmin.from('submissions').delete().eq('creator_id', creatorId);
      await supabaseAdmin.from('payout_requests').delete().eq('creator_id', creatorId);
      await supabaseAdmin.from('profiles').delete().or(`id.eq.${creatorId},email.eq.${cleanEmail}`);

      try {
        await supabaseAdmin.auth.admin.deleteUser(creatorId);
      } catch {}

      await supabaseAdmin.from('platform_settings').upsert({
        key: 'deleted_creator_ids',
        value: this.data.deleted_creator_ids,
        updated_at: new Date().toISOString(),
      });
    } catch (e) {
      console.warn('[Pages DB] removeCreatorById Supabase delete warning:', e);
    }

    console.log(`[Pages DB] Manually removed creator: ${profile.email} (${creatorId})`);
    return true;
  }

  async getProfileByIdAsync(id: string): Promise<Profile | undefined> {
    const cached = this.getProfileById(id);
    if (cached) return cached;
    try {
      const { data, error } = await supabaseAdmin.from('profiles').select('*').eq('id', id).single();
      if (!error && data) {
        const existingIdx = this.data.profiles.findIndex((p) => p.id === id);
        const existingProfile = existingIdx !== -1 ? this.data.profiles[existingIdx] : undefined;

        const resolvedPaymentMethod =
          (data.payment_method as any) ||
          (data.payment_details?.payment_method as any) ||
          (data.payment_details?.method as any) ||
          (existingProfile?.payment_method as any) ||
          undefined;

        const resolvedPaymentDetails = data.payment_details && typeof data.payment_details === 'object' && Object.keys(data.payment_details).length > 0
          ? { ...(existingProfile?.payment_details || {}), ...data.payment_details }
          : { ...(existingProfile?.payment_details || {}) };

        if (resolvedPaymentMethod && !resolvedPaymentDetails.payment_method) {
          resolvedPaymentDetails.payment_method = resolvedPaymentMethod;
          resolvedPaymentDetails.method = resolvedPaymentMethod;
        }

        const isBanned =
          isUserBlacklisted(data.id) ||
          isEmailBlacklisted(data.email) ||
          Boolean(existingProfile?.is_banned) ||
          Boolean(data.is_banned) ||
          Boolean(data.payment_details?.is_banned) ||
          isBankAccountBlacklisted(resolvedPaymentDetails?.account_number) ||
          isBankAccountBlacklisted(resolvedPaymentDetails?.accountNumber) ||
          isBankAccountBlacklisted(resolvedPaymentDetails?.nigerian_account_number) ||
          isBankAccountBlacklisted(resolvedPaymentDetails?.nigerianAccountNumber);

        if (isBanned && resolvedPaymentDetails) {
          resolvedPaymentDetails.is_banned = true;
          resolvedPaymentDetails.banned_at =
            data.banned_at || data.payment_details?.banned_at || existingProfile?.banned_at || new Date().toISOString();
          resolvedPaymentDetails.ban_reason =
            data.ban_reason || data.payment_details?.ban_reason || existingProfile?.ban_reason || 'Permanent platform ban';
        }

        const profile: Profile = {
          id: data.id,
          email: data.email,
          display_name: data.display_name,
          role: data.role as any,
          country: data.country,
          preferred_category: data.preferred_category || 'PAGE_TURNING',
          is_adult_confirmed: data.is_adult_confirmed,
          payment_method: resolvedPaymentMethod,
          payment_details: resolvedPaymentDetails,
          avatar_url: data.avatar_url || undefined,
          bio: data.bio || undefined,
          date_of_birth: data.date_of_birth || undefined,
          password: data.password || undefined,
          is_banned: isBanned,
          banned_at: isBanned
            ? (data.banned_at || data.payment_details?.banned_at || existingProfile?.banned_at || new Date().toISOString())
            : undefined,
          ban_reason: isBanned
            ? (data.ban_reason || data.payment_details?.ban_reason || existingProfile?.ban_reason || 'Permanent platform ban')
            : undefined,
          created_at: data.created_at || new Date().toISOString(),
        };
        if (existingIdx !== -1) {
          this.data.profiles[existingIdx] = { ...this.data.profiles[existingIdx], ...profile };
        } else {
          this.data.profiles.push(profile);
        }
        this.save();
        return this.data.profiles[existingIdx !== -1 ? existingIdx : this.data.profiles.length - 1];
      }
    } catch { }
    return undefined;
  }

  getProfileByEmail(email: string): Profile | undefined {
    return this.data.profiles.find((p) => p.email.toLowerCase() === email.trim().toLowerCase());
  }

  async getProfileByEmailAsync(email: string): Promise<Profile | undefined> {
    const cached = this.getProfileByEmail(email);
    if (cached) return cached;
    try {
      const { data, error } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .ilike('email', email.trim())
        .single();
      if (!error && data) {
        const existingIdx = this.data.profiles.findIndex((p) => p.email.toLowerCase() === email.trim().toLowerCase());
        const existingProfile = existingIdx !== -1 ? this.data.profiles[existingIdx] : undefined;

        const resolvedPaymentMethod =
          (data.payment_method as any) ||
          (data.payment_details?.payment_method as any) ||
          (data.payment_details?.method as any) ||
          (existingProfile?.payment_method as any) ||
          undefined;

        const resolvedPaymentDetails = data.payment_details && typeof data.payment_details === 'object' && Object.keys(data.payment_details).length > 0
          ? { ...(existingProfile?.payment_details || {}), ...data.payment_details }
          : { ...(existingProfile?.payment_details || {}) };

        if (resolvedPaymentMethod && !resolvedPaymentDetails.payment_method) {
          resolvedPaymentDetails.payment_method = resolvedPaymentMethod;
          resolvedPaymentDetails.method = resolvedPaymentMethod;
        }

        const profile: Profile = {
          id: data.id,
          email: data.email,
          display_name: data.display_name,
          role: data.role as any,
          country: data.country,
          preferred_category: data.preferred_category || 'PAGE_TURNING',
          is_adult_confirmed: data.is_adult_confirmed,
          payment_method: resolvedPaymentMethod,
          payment_details: resolvedPaymentDetails,
          avatar_url: data.avatar_url || undefined,
          bio: data.bio || undefined,
          date_of_birth: data.date_of_birth || undefined,
          password: data.password || undefined,
          created_at: data.created_at || new Date().toISOString(),
        };
        if (existingIdx !== -1) {
          this.data.profiles[existingIdx] = { ...this.data.profiles[existingIdx], ...profile };
        } else {
          this.data.profiles.push(profile);
        }
        this.save();
        return this.data.profiles[existingIdx !== -1 ? existingIdx : this.data.profiles.length - 1];
      }
    } catch { }
    return undefined;
  }

  async getMembership(userId: string): Promise<PlatformMembership | undefined> {
    const mem = this.data.platform_memberships.find(
      (m) => m.user_id === userId && m.platform_id === PLATFORM_ID
    );
    if (mem) return mem;

    try {
      const { data, error } = await supabaseAdmin
        .from('platform_memberships')
        .select('*')
        .eq('user_id', userId)
        .eq('platform_id', PLATFORM_ID)
        .single();
      if (!error && data) {
        const mapped: PlatformMembership = {
          id: data.id,
          user_id: data.user_id,
          platform_id: data.platform_id,
          role: data.role,
          terms_agreed: Boolean(data.terms_agreed),
          terms_agreed_at: data.terms_agreed_at,
          terms_signature: data.terms_signature,
          created_at: data.created_at,
        };
        this.data.platform_memberships.push(mapped);
        this.save();
        return mapped;
      }
    } catch { }
    return undefined;
  }

  async enrollMembership(userId: string, signatureName: string): Promise<PlatformMembership> {
    const profile = await this.getProfileByIdAsync(userId);
    if (!profile) throw new Error('User not found.');

    const now = new Date().toISOString();
    const existing = await this.getMembership(userId);
    if (existing) {
      existing.terms_agreed = true;
      existing.terms_agreed_at = now;
      existing.terms_signature = signatureName;
      this.save();

      await supabaseAdmin.from('platform_memberships').upsert({
        id: existing.id,
        user_id: userId,
        platform_id: PLATFORM_ID,
        role: existing.role,
        terms_agreed: true,
        terms_agreed_at: now,
        terms_signature: signatureName,
      });

      return existing;
    }

    const membership: PlatformMembership = {
      id: ensureUuid(),
      user_id: userId,
      platform_id: PLATFORM_ID,
      role: profile.role,
      terms_agreed: true,
      terms_agreed_at: now,
      terms_signature: signatureName,
      created_at: now,
    };

    this.data.platform_memberships.push(membership);
    this.save();

    await supabaseAdmin.from('platform_memberships').insert({
      id: membership.id,
      user_id: userId,
      platform_id: PLATFORM_ID,
      role: membership.role,
      terms_agreed: true,
      terms_agreed_at: now,
      terms_signature: signatureName,
      created_at: now,
    });

    return membership;
  }

  async createProfileAsync(profileData: Profile, signatureName?: string): Promise<Profile> {
    const id = ensureUuid(profileData.id);
    const profile: Profile = {
      ...profileData,
      id,
      email: profileData.email.trim().toLowerCase(),
      preferred_category: profileData.preferred_category || 'PAGE_TURNING',
      sample_status: profileData.sample_status || 'NOT_SUBMITTED',
      is_adult_confirmed: Boolean(profileData.is_adult_confirmed),
      created_at: new Date().toISOString(),
    };
    this.data.profiles.push(profile);

    // Enroll in pinkroom_pages
    const membership: PlatformMembership = {
      id: ensureUuid(),
      user_id: id,
      platform_id: PLATFORM_ID,
      role: profile.role,
      terms_agreed: true,
      terms_agreed_at: new Date().toISOString(),
      terms_signature: signatureName || profile.display_name,
      created_at: new Date().toISOString(),
    };
    this.data.platform_memberships.push(membership);
    this.save();

    // Supabase sync
    try {
      try {
        await supabaseAdmin.auth.admin.createUser({
          id: profile.id,
          email: profile.email,
          password: profile.password || 'Pink@2026',
          email_confirm: true,
          user_metadata: { display_name: profile.display_name, role: profile.role },
        });
      } catch {}

      await supabaseAdmin.from('profiles').upsert(
        {
          id: profile.id,
          email: profile.email,
          display_name: profile.display_name,
          role: profile.role,
          country: profile.country || 'Nigeria',
          preferred_category: profile.preferred_category || 'PAGE_TURNING',
          is_adult_confirmed: Boolean(profile.is_adult_confirmed),
          avatar_url: profile.avatar_url || null,
          bio: profile.bio || null,
          date_of_birth: profile.date_of_birth || null,
          sample_status: profile.sample_status || 'NOT_SUBMITTED',
          sample_submission_id: profile.sample_submission_id || null,
          sample_review_notes: profile.sample_review_notes || null,
          payment_method: profile.payment_method || null,
          payment_details: profile.payment_details || {},
          password: profile.password || null,
          agreement_signed: Boolean(profile.agreement_signed ?? true),
          agreement_signed_at: profile.agreement_signed_at || profile.created_at,
          agreement_signature_name: profile.agreement_signature_name || profile.display_name,
          created_at: profile.created_at,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'email' }
      );

      await supabaseAdmin.from('platform_memberships').upsert(
        {
          id: membership.id,
          user_id: id,
          platform_id: PLATFORM_ID,
          role: membership.role,
          terms_agreed: true,
          terms_agreed_at: membership.terms_agreed_at,
          terms_signature: membership.terms_signature,
          created_at: membership.created_at,
        },
        { onConflict: 'user_id,platform_id' }
      );
    } catch (e) {
      console.error('[Pages DB] Profile Supabase sync error:', e);
    }

    return profile;
  }

  updateProfile(id: string, updates: Partial<Profile>): Profile {
    const profile = this.getProfileById(id);
    if (!profile) throw new Error('Profile not found.');

    const isNewMethodActive = updates.payment_method && updates.payment_method !== 'PAYPAL' && updates.payment_method !== 'WISE';
    const mergedDetails = updates.payment_details !== undefined
      ? { ...(profile.payment_details || {}), ...updates.payment_details }
      : (profile.payment_details ? { ...profile.payment_details } : undefined);

    if (isNewMethodActive && mergedDetails) {
      delete (mergedDetails as any).paypal_email;
      delete (mergedDetails as any).paypalEmail;
      delete (mergedDetails as any).wise_email;
      delete (mergedDetails as any).wiseEmail;
    }
    if (updates.payment_method && mergedDetails) {
      mergedDetails.payment_method = updates.payment_method;
      mergedDetails.method = updates.payment_method;
    }

    Object.assign(profile, updates);
    if (mergedDetails !== undefined) {
      profile.payment_details = mergedDetails;
    }

    const isNowBanned = updates.is_banned !== undefined ? updates.is_banned : profile.is_banned;
    if (!isNowBanned && profile.payment_details) {
      delete (profile.payment_details as any).is_banned;
      delete (profile.payment_details as any).banned_at;
      delete (profile.payment_details as any).ban_reason;
    }

    this.save();
    // Safely sync to Supabase using syncProfileToSupabase (respects check constraint and enhanced payment details)
    this.syncProfileToSupabase(profile);
    return profile;
  }

  async updateProfileAsync(id: string, updates: Partial<Profile>): Promise<Profile> {
    const profile = this.updateProfile(id, updates);
    await this.syncProfileToSupabase(profile);
    return profile;
  }

  // ==========================================
  // SUBMISSIONS (Scoped to pinkroom_pages)
  // ==========================================
  getSubmissions(filters?: {
    creatorId?: string;
    status?: SubmissionStatus;
    search?: string;
  }): Submission[] {
    this.reload();
    return this.data.submissions
      .filter((s) => {
        if (s.platform_id !== PLATFORM_ID && s.category !== 'PAGE_TURNING') return false;
        if (filters?.creatorId && s.creator_id !== filters.creatorId) return false;
        if (filters?.status && s.status !== filters.status) return false;
        if (filters?.search) {
          const q = filters.search.toLowerCase();
          const matchTitle = s.title.toLowerCase().includes(q);
          const matchCreator = (s.creator_name || '').toLowerCase().includes(q);
          const matchEmail = (s.creator_email || '').toLowerCase().includes(q);
          if (!matchTitle && !matchCreator && !matchEmail) return false;
        }
        return true;
      })
      .map((s) => {
        if (!s.creator_name || !s.creator_email) {
          const creator = this.data.profiles.find((p) => p.id === s.creator_id);
          if (creator) {
            return {
              ...s,
              creator_name: s.creator_name || creator.display_name,
              creator_email: s.creator_email || creator.email,
            };
          }
        }
        return s;
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  getSubmissionById(id: string): Submission | undefined {
    return this.data.submissions.find((s) => s.id === id && (s.platform_id === PLATFORM_ID || s.category === 'PAGE_TURNING'));
  }

  detectDuplicateSubmission(
    creatorId: string,
    candidate: {
      id?: string;
      file_name?: string;
      original_filename?: string;
      file_size_bytes?: number;
      duration_seconds?: number;
      file_url?: string;
      storage_key?: string;
    }
  ): { isDuplicate: boolean; duplicateOf?: Submission } {
    this.reload();
    const subs = (this.data.submissions || []).filter(
      (s) => s.creator_id === creatorId && s.id !== candidate.id
    );

    const norm = (str?: string) =>
      (str || '')
        .toLowerCase()
        .replace(/^.*?-\s*/, '')
        .replace(/[^a-z0-9]/g, '')
        .trim();

    const candidateNormName = norm(candidate.original_filename || candidate.file_name);

    for (const s of subs) {
      if (
        (candidate.file_url && s.file_url && candidate.file_url === s.file_url) ||
        (candidate.storage_key && s.storage_key && candidate.storage_key === s.storage_key)
      ) {
        return { isDuplicate: true, duplicateOf: s };
      }

      const sNormName = norm(s.original_filename || s.file_name);
      if (candidateNormName && sNormName && candidateNormName === sNormName) {
        if (
          (candidate.file_size_bytes && s.file_size_bytes && candidate.file_size_bytes === s.file_size_bytes) ||
          (candidate.duration_seconds && s.duration_seconds && Math.abs(candidate.duration_seconds - s.duration_seconds) <= 2)
        ) {
          return { isDuplicate: true, duplicateOf: s };
        }
      }

      if (
        candidate.file_size_bytes &&
        s.file_size_bytes &&
        candidate.file_size_bytes > 100000 &&
        candidate.file_size_bytes === s.file_size_bytes &&
        candidate.duration_seconds &&
        s.duration_seconds &&
        Math.abs(candidate.duration_seconds - s.duration_seconds) <= 1
      ) {
        return { isDuplicate: true, duplicateOf: s };
      }
    }

    return { isDuplicate: false };
  }

  flagExistingDuplicateSubmissions(): { flaggedCount: number; flaggedSubmissionIds: string[] } {
    this.reload();
    const candidates = (this.data.submissions || [])
      .filter((s) => s.platform_id === PLATFORM_ID && !s.is_sample)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    const originals: Submission[] = [];
    const flaggedSubmissionIds: string[] = [];
    const normalizeName = (value?: string) =>
      (value || '')
        .toLowerCase()
        .replace(/^.*?-\s*/, '')
        .replace(/[^a-z0-9]/g, '')
        .trim();

    for (const submission of candidates) {
      const submissionName = normalizeName(submission.original_filename || submission.file_name);
      const duplicateOf = originals.find((original) => {
        if (original.creator_id !== submission.creator_id) return false;
        if (
          (submission.file_url && original.file_url && submission.file_url === original.file_url) ||
          (submission.storage_key && original.storage_key && submission.storage_key === original.storage_key)
        ) {
          return true;
        }

        const originalName = normalizeName(original.original_filename || original.file_name);
        const sameNameAndMetadata = submissionName && originalName && submissionName === originalName && (
          (submission.file_size_bytes && original.file_size_bytes && submission.file_size_bytes === original.file_size_bytes) ||
          (submission.duration_seconds && original.duration_seconds && Math.abs(submission.duration_seconds - original.duration_seconds) <= 2)
        );
        const sameMediaMetadata = submission.file_size_bytes && original.file_size_bytes && submission.file_size_bytes > 100000 &&
          submission.file_size_bytes === original.file_size_bytes && submission.duration_seconds && original.duration_seconds &&
          Math.abs(submission.duration_seconds - original.duration_seconds) <= 1;

        return Boolean(sameNameAndMetadata || sameMediaMetadata);
      });

      if (!duplicateOf) {
        if (!submission.is_duplicate) originals.push(submission);
        continue;
      }

      if (!submission.is_duplicate || submission.status !== 'REJECTED') {
        submission.is_duplicate = true;
        submission.duplicate_of_id = duplicateOf.id;
        submission.status = 'REJECTED';
        submission.agreed_rate_usd = 0;
        submission.rejection_reason = `Duplicate video file submission: Matches earlier recording #${duplicateOf.id} ("${duplicateOf.title}"). Duplicate submissions are rejected.`;
        submission.updated_at = new Date().toISOString();
        flaggedSubmissionIds.push(submission.id);
        this.syncSubmissionToSupabase(submission);
      }
    }

    if (flaggedSubmissionIds.length > 0) {
      this.save();
    }

    return { flaggedCount: flaggedSubmissionIds.length, flaggedSubmissionIds };
  }

  createSubmission(submission: {
    id?: string;
    creator_id: string;
    creator_name?: string;
    creator_email?: string;
    title: string;
    category?: string;
    duration_seconds: number;
    file_url: string;
    file_name?: string;
    file_size_bytes?: number;
    notes?: string;
    is_sample?: boolean;
    is_not_faceless?: boolean;
    is_office_bonus?: boolean;
    bonus_amount_usd?: number;
    agreed_rate_usd?: number;
    storage_provider?: StorageProvider;
    storage_key?: string;
    upload_id?: string;
    original_filename?: string;
    detected_mime_type?: string;
    verified_duration_seconds?: number;
    upload_status?: UploadStatus;
    processing_status?: ProcessingStatus;
    preview_file_key?: string;
    preview_url?: string;
    is_duplicate?: boolean;
    duplicate_of_id?: string;
    rejection_reason?: string;
    status?: SubmissionStatus;
  }): Submission {
    // Idempotency: if submission with this id already exists, update and return it
    if (submission.id) {
      const existing = this.data.submissions.find((s) => s.id === submission.id);
      if (existing) {
        Object.assign(existing, submission, { updated_at: new Date().toISOString() });
        this.save();
        this.syncSubmissionToSupabase(existing);
        return existing;
      }
    }

    // Invariant: Creator must have their 30s sample approved before uploading full paid videos
    if (!submission.is_sample) {
      const creator = this.getProfileById(submission.creator_id);
      if (creator && creator.role === 'CREATOR' && creator.sample_status !== 'APPROVED') {
        throw new Error(
          'Audition required: You must submit a 30-second audition sample and receive Admin approval before uploading full production videos.'
        );
      }
    }

    const id = submission.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submission.id)
      ? submission.id
      : ensureUuid();
    const now = new Date().toISOString();
    const isSample = Boolean(submission.is_sample);

    const creator = this.getProfileById(submission.creator_id);
    const creatorName = submission.creator_name || creator?.display_name || 'Creator';
    let fileName = submission.file_name || (isSample ? 'audition_sample.mp4' : 'page_turning.mp4');
    if (!fileName.toLowerCase().startsWith(creatorName.toLowerCase())) {
      fileName = `${creatorName} - ${fileName}`;
    }

    // Check for duplicate video submission
    const duplicateCheck = this.detectDuplicateSubmission(submission.creator_id, {
      id,
      file_name: fileName,
      original_filename: submission.original_filename,
      file_size_bytes: submission.file_size_bytes,
      duration_seconds: submission.duration_seconds,
      file_url: submission.file_url,
      storage_key: submission.storage_key,
    });

    const isDuplicate = Boolean(submission.is_duplicate || duplicateCheck.isDuplicate);
    const duplicateOfId = submission.duplicate_of_id || duplicateCheck.duplicateOf?.id;
    const initialStatus: SubmissionStatus = isDuplicate ? 'REJECTED' : (isSample ? 'UNDER_REVIEW' : 'SUBMITTED');
    const rejectionReason = isDuplicate
      ? (submission.rejection_reason || `Duplicate video file submission: Matches earlier recording #${duplicateOfId} ("${duplicateCheck.duplicateOf?.title || 'Existing submission'}"). Duplicate submissions are rejected.`)
      : submission.rejection_reason;

    const isNotFaceless = Boolean(submission.is_not_faceless);
    const agreedRate = isDuplicate ? 0 : (isSample ? 1.0 : (isNotFaceless ? 50.0 : (submission.agreed_rate_usd ?? (submission.is_office_bonus ? 15.0 : RATE_PER_VIDEO_USD))));

    const newSub: Submission = {
      storage_provider: submission.storage_provider || (process.env.STORAGE_PROVIDER === 'supabase' ? 'supabase' : 'hostinger'),
      upload_status: submission.upload_status || 'COMPLETED',
      processing_status: submission.processing_status || 'READY',
      original_filename: submission.original_filename || fileName,
      verified_duration_seconds: submission.verified_duration_seconds || submission.duration_seconds,
      storage_key: submission.storage_key || submission.file_url,
      ...submission,
      id,
      platform_id: PLATFORM_ID,
      creator_id: submission.creator_id,
      creator_name: creatorName,
      creator_email: submission.creator_email || creator?.email,
      title: submission.title,
      category: 'PAGE_TURNING',
      duration_seconds: submission.duration_seconds,
      file_url: submission.file_url,
      file_name: fileName,
      file_size_bytes: submission.file_size_bytes || 0,
      status: initialStatus,
      is_duplicate: isDuplicate,
      duplicate_of_id: duplicateOfId,
      rejection_reason: rejectionReason,
      is_sample: isSample,
      is_not_faceless: isNotFaceless,
      agreed_rate_usd: agreedRate,
      payout_status: 'UNPAID',
      notes: submission.notes,
      version_number: 1,
      created_at: now,
      updated_at: now,
    };

    this.data.submissions.unshift(newSub);
    const ver1: SubmissionVersion = {
      id: ensureUuid(),
      submission_id: id,
      version_number: 1,
      file_url: newSub.file_url,
      file_name: newSub.file_name,
      file_size_bytes: newSub.file_size_bytes,
      duration_seconds: newSub.duration_seconds,
      notes: newSub.notes,
      created_at: now,
    };
    this.data.submission_versions.push(ver1);

    if (isSample && creator) {
      creator.sample_status = 'PENDING_REVIEW';
      creator.sample_submission_id = id;
      this.syncProfileToSupabase(creator);
    }

    this.save();
    this.syncSubmissionToSupabase(newSub);
    this.syncSubmissionVersionToSupabase(ver1);

    if (!isDuplicate) {
      // In-app & email notification to creator (for both sample and full video)
      this.createNotification({
        user_id: newSub.creator_id,
        title: isSample
          ? '30-Second Audition Submitted for Review'
          : `Page-Turning Video Submitted: "${newSub.title}"`,
        message: isSample
          ? 'Your 30-second audition sample has been received and is queued for administrative review. You will be notified as soon as a decision is made.'
          : `Your video "${newSub.title}" has been submitted for admin quality inspection.`,
        type: 'REVIEW',
        link: isSample ? '/creator/upload' : '/creator/videos',
      });

      // Transactional alert to all admins (for both sample and full video)
      this.notifyAdmins({
        title: isSample
          ? `New Audition Sample Submitted: ${creatorName}`
          : `New Video Submitted: "${newSub.title}"`,
        message: isSample
          ? `${creatorName} (${newSub.creator_email || creator?.email || 'Creator'}) submitted a 30-second audition sample for review. Action required to approve/reject before they can upload full paid videos.`
          : `${creatorName} (${newSub.creator_email || creator?.email || 'Creator'}) submitted a new page-turning video "${newSub.title}" (${Math.round(newSub.duration_seconds)}s) for review.`,
        type: 'REVIEW',
        link: '/admin/submissions',
      });
    }

    return newSub;
  }

  async createSubmissionAsync(submission: any): Promise<Submission> {
    const sub = this.createSubmission(submission);
    if (sub.is_duplicate) return sub;
    const ver = this.data.submission_versions.find(
      (v) => v.submission_id === sub.id && v.version_number === 1
    );
    await Promise.allSettled([
      this.syncSubmissionToSupabase(sub),
      ver ? this.syncSubmissionVersionToSupabase(ver) : Promise.resolve(),
      sendNotificationEmail({
        to: ADMIN_NOTIFICATION_EMAILS,
        recipientName: 'Admin',
        type: 'REVIEW',
        title: sub.is_sample
          ? `New Audition Sample Submitted: ${sub.creator_name}`
          : `New Video Submitted: "${sub.title}"`,
        message: sub.is_sample
          ? `${sub.creator_name} (${sub.creator_email}) submitted a 30-second audition sample for review. Action required to approve/reject before they can upload full paid videos.`
          : `${sub.creator_name} (${sub.creator_email}) submitted a new page-turning video "${sub.title}" (${Math.round(sub.duration_seconds)}s) for review.`,
        link: '/admin/submissions',
      }),
    ]);
    return sub;
  }

  createRevision(submissionId: string, revision: {
    file_url: string;
    file_name: string;
    file_size_bytes: number;
    duration_seconds: number;
    notes?: string;
  }): Submission {
    const sub = this.getSubmissionById(submissionId);
    if (!sub) throw new Error('Submission not found.');

    const newVersion = (sub.version_number || 1) + 1;
    const now = new Date().toISOString();

    sub.file_url = revision.file_url;
    sub.file_name = revision.file_name;
    sub.file_size_bytes = revision.file_size_bytes;
    sub.duration_seconds = revision.duration_seconds;
    sub.status = 'SUBMITTED';
    sub.revision_notes = undefined;
    sub.rejection_reason = undefined;
    sub.version_number = newVersion;
    sub.updated_at = now;

    const newVer: SubmissionVersion = {
      id: ensureUuid(),
      submission_id: sub.id,
      version_number: newVersion,
      file_url: revision.file_url,
      file_name: revision.file_name,
      file_size_bytes: revision.file_size_bytes,
      duration_seconds: revision.duration_seconds,
      notes: revision.notes,
      created_at: now,
    };
    this.data.submission_versions.push(newVer);

    this.save();
    this.syncSubmissionToSupabase(sub);
    this.syncSubmissionVersionToSupabase(newVer);

    this.createNotification({
      user_id: sub.creator_id,
      title: `Revision Uploaded: "${sub.title}" (v${newVersion})`,
      message: `Version ${newVersion} of "${sub.title}" has been successfully uploaded and is pending admin review.`,
      type: 'REVIEW',
      link: '/creator/videos',
    });

    this.notifyAdmins({
      title: `Revision Submitted: "${sub.title}" (v${newVersion})`,
      message: `${sub.creator_name || 'Creator'} submitted a revised version (v${newVersion}) of "${sub.title}" for review.`,
      type: 'REVIEW',
      link: '/admin/submissions',
    });

    return sub;
  }

  async createRevisionAsync(
    submissionId: string,
    revision: {
      file_url: string;
      file_name: string;
      file_size_bytes: number;
      duration_seconds: number;
      notes?: string;
    }
  ): Promise<Submission> {
    const sub = this.createRevision(submissionId, revision);
    const ver = this.data.submission_versions.find(
      (v) => v.submission_id === sub.id && v.version_number === sub.version_number
    );
    await Promise.allSettled([
      this.syncSubmissionToSupabase(sub),
      ver ? this.syncSubmissionVersionToSupabase(ver) : Promise.resolve(),
      sendNotificationEmail({
        to: ADMIN_NOTIFICATION_EMAILS,
        recipientName: 'Admin',
        type: 'REVIEW',
        title: `Revision Submitted: "${sub.title}" (v${sub.version_number})`,
        message: `${sub.creator_name || 'Creator'} submitted a revised version (v${sub.version_number}) of "${sub.title}" for review.`,
        link: '/admin/submissions',
      }),
    ]);
    return sub;
  }

  getSubmissionVersions(submissionId: string): SubmissionVersion[] {
    this.reload();
    return (this.data.submission_versions || [])
      .filter((v) => v.submission_id === submissionId)
      .sort((a, b) => a.version_number - b.version_number);
  }

  // ==========================================
  // IDEMPOTENT APPROVAL & REVIEW WORKFLOW
  // ==========================================
  approveSubmission(submissionId: string, adminUser: Profile): Submission {
    const sub = this.getSubmissionById(submissionId);
    if (!sub) throw new Error('Submission not found on page-turning platform.');

    if (sub.payout_status === 'PAID') {
      throw new Error('This submission has already been paid out and cannot be modified.');
    }

    sub.status = 'APPROVED';
    sub.updated_at = new Date().toISOString();
    sub.rejection_reason = undefined;
    sub.revision_notes = undefined;

    // Idempotency: verify only one credit entry is ever created per submission (auditions are unpaid)
    const existingCredit = this.data.earnings_ledger.find(
      (l) => l.submission_id === submissionId && l.type === 'CREDIT' && l.platform_id === PLATFORM_ID
    );

    if (!existingCredit && !sub.is_sample && sub.agreed_rate_usd > 0) {
      const creditEntry: EarningsLedgerEntry = {
        id: ensureUuid(),
        platform_id: PLATFORM_ID,
        creator_id: sub.creator_id,
        submission_id: sub.id,
        type: 'CREDIT',
        amount_usd: sub.agreed_rate_usd,
        description: `Approval credit: ${sub.title}`,
        created_at: new Date().toISOString(),
      };
      this.data.earnings_ledger.push(creditEntry);
      this.syncLedgerToSupabase(creditEntry);
    }

    // Update creator audition status if this is an audition sample
    if (sub.is_sample) {
      const creator = this.getProfileById(sub.creator_id);
      if (creator) {
        creator.sample_status = 'APPROVED';
        creator.sample_submission_id = sub.id;
        creator.sample_review_notes = 'Audition meets quality guidelines. Full production unlocked.';
        this.syncProfileToSupabase(creator);
      }
    }

    // In-app & email notification
    this.createNotification({
      user_id: sub.creator_id,
      title: sub.is_sample ? '30s Audition Approved! 🎉' : `Page-Turning Video Approved! (+$${sub.agreed_rate_usd.toFixed(2)})`,
      message: sub.is_sample
        ? 'Your 30-second audition was approved! Full production unlocked: you may now upload your 8 full videos ($40 each).'
        : `Your page-turning video "${sub.title}" was approved. $${sub.agreed_rate_usd.toFixed(2)} USD has been added to your page-turning balance.`,
      type: 'REVIEW',
      link: sub.is_sample ? '/creator/upload' : '/creator/videos',
    });

    this.save();
    this.syncSubmissionToSupabase(sub);

    try {
      this.checkAndUpdateReferralMilestone(sub.creator_id);
    } catch (refErr) {
      console.warn('Referral milestone check warning:', refErr);
    }

    return sub;
  }

  rejectSubmission(submissionId: string, reason: string, adminUser: Profile): Submission {
    const sub = this.getSubmissionById(submissionId);
    if (!sub) throw new Error('Submission not found.');

    sub.status = 'REJECTED';
    sub.rejection_reason = reason.trim();
    sub.updated_at = new Date().toISOString();

    if (sub.is_sample) {
      const creator = this.getProfileById(sub.creator_id);
      if (creator) {
        creator.sample_status = 'REJECTED';
        creator.sample_review_notes = reason.trim();
        this.syncProfileToSupabase(creator);
      }
    }

    this.createNotification({
      user_id: sub.creator_id,
      title: sub.is_sample ? 'Audition Sample Rejected' : 'Page-Turning Submission Not Approved',
      message: sub.is_sample
        ? `Audition sample could not be approved. Reason: ${reason.trim()}`
        : `Your video "${sub.title}" could not be approved. Reason: ${reason.trim()}`,
      type: 'REVIEW',
      link: sub.is_sample ? '/creator/upload' : '/creator/videos',
    });

    this.save();
    this.syncSubmissionToSupabase(sub);
    return sub;
  }

  requestRevision(submissionId: string, notes: string, adminUser: Profile): Submission {
    const sub = this.getSubmissionById(submissionId);
    if (!sub) throw new Error('Submission not found.');

    sub.status = 'REVISION_REQUESTED';
    sub.revision_notes = notes.trim();
    sub.updated_at = new Date().toISOString();

    if (sub.is_sample) {
      const creator = this.getProfileById(sub.creator_id);
      if (creator) {
        creator.sample_status = 'REVISION_REQUESTED';
        creator.sample_review_notes = notes.trim();
        this.syncProfileToSupabase(creator);
      }
    }

    this.createNotification({
      user_id: sub.creator_id,
      title: sub.is_sample ? 'Audition Sample Revision Requested' : 'Revision Requested for Page-Turning Video',
      message: sub.is_sample
        ? `Revision requested for your audition sample: ${notes.trim()}`
        : `Editorial changes requested for "${sub.title}": ${notes.trim()}`,
      type: 'REVIEW',
      link: sub.is_sample ? '/creator/upload' : '/creator/videos',
    });

    this.save();
    this.syncSubmissionToSupabase(sub);
    return sub;
  }

  // ==========================================
  // EARNINGS & PAYOUTS (Strictly Isolated)
  // ==========================================
  getCreatorStats(creatorId: string) {
    this.reload();
    const creator = this.getProfileById(creatorId);

    // Strictly page_turning platform videos
    const creatorSubmissions = this.data.submissions.filter(
      (s) => s.creator_id === creatorId && (s.platform_id === PLATFORM_ID || s.category === 'PAGE_TURNING')
    );

    // Filter full production videos (audition samples earn $1.00 bonus upon approval)
    const approvedSubmissions = creatorSubmissions.filter((s) => s.status === 'APPROVED' && !s.is_sample);
    const approvedSamples = creatorSubmissions.filter((s) => s.status === 'APPROVED' && s.is_sample);
    const eligibleForPayout = approvedSubmissions.filter((s) => s.payout_status === 'UNPAID');
    const reservedSubmissions = approvedSubmissions.filter((s) => s.payout_status === 'RESERVED');
    const paidSubmissions = approvedSubmissions.filter((s) => s.payout_status === 'PAID');
    const pendingReviewSubmissions = creatorSubmissions.filter((s) =>
      ['SUBMITTED', 'UNDER_REVIEW', 'PROCESSING'].includes(s.status) && !s.is_sample
    );

    const sampleApprovedEarnings = approvedSamples.reduce((sum, s) => sum + (s.agreed_rate_usd || 1.0), 0);
    const sampleUnpaidEarnings = approvedSamples.filter((s) => s.payout_status === 'UNPAID').reduce((sum, s) => sum + (s.agreed_rate_usd || 1.0), 0);
    const samplePaidEarnings = approvedSamples.filter((s) => s.payout_status === 'PAID').reduce((sum, s) => sum + (s.agreed_rate_usd || 1.0), 0);

    const approvedEarnings = approvedSubmissions.reduce((sum, s) => sum + s.agreed_rate_usd, 0) + sampleApprovedEarnings;
    const availablePayoutBalance = eligibleForPayout.reduce((sum, s) => sum + s.agreed_rate_usd, 0) + sampleUnpaidEarnings;
    const reservedBalance = reservedSubmissions.reduce((sum, s) => sum + s.agreed_rate_usd, 0);
    const totalPaid = paidSubmissions.reduce((sum, s) => sum + s.agreed_rate_usd, 0) + samplePaidEarnings;
    const pendingReviewValue = pendingReviewSubmissions.reduce((sum, s) => sum + s.agreed_rate_usd, 0);

    const minRequired = MIN_PAYOUT_VIDEOS;
    const eligibleCount = eligibleForPayout.length;
    const canRequestPayout = eligibleCount >= minRequired;
    const remainingToUnlock = Math.max(0, minRequired - eligibleCount);

    return {
      totalSubmissions: creatorSubmissions.length,
      approvedCount: approvedSubmissions.length,
      approvedFullCount: approvedSubmissions.length,
      paidCount: paidSubmissions.length,
      reservedCount: reservedSubmissions.length,
      pendingCount: pendingReviewSubmissions.length,
      eligibleCount,
      approvedUnpaidCount: eligibleCount,
      approved_unpaid_count: eligibleCount,
      minRequired,
      remainingToUnlock,
      canRequestPayout,
      approvedEarnings,
      availablePayoutBalance,
      availableBalance: availablePayoutBalance,
      available_balance: availablePayoutBalance,
      sampleApprovedEarnings,
      sampleUnpaidEarnings,
      samplePaidEarnings,
      sampleBonusPaid: samplePaidEarnings > 0 || (sampleApprovedEarnings > 0 && sampleUnpaidEarnings === 0),
      auditionBonusEarned: sampleApprovedEarnings > 0,
      reservedBalance,
      reservedAmount: reservedBalance,
      reserved_amount: reservedBalance,
      totalPaid,
      total_paid: totalPaid,
      pendingReviewValue,
      eligibleSubmissions: eligibleForPayout,
      sampleStatus: creator?.sample_status || 'NOT_SUBMITTED',
      sampleReviewNotes: creator?.sample_review_notes || null,
      sampleSubmissionId: creator?.sample_submission_id || null,
    };
  }

  requestPayout(
    creatorId: string,
    paymentMethod?: PaymentMethodType,
    paymentDestination?: string
  ): PayoutRequest {
    const stats = this.getCreatorStats(creatorId);
    if (!stats.canRequestPayout) {
      throw new Error(
        `Creators must accumulate at least ${stats.minRequired} approved, unpaid page-turning videos before requesting a payout (currently eligible: ${stats.eligibleCount} videos).`
      );
    }

    const creator = this.getProfileById(creatorId);
    if (!creator) throw new Error('Creator not found.');

    const isNonNigerian = Boolean(creator.country && creator.country !== 'Nigeria');

    let resolvedMethod = paymentMethod || creator.payment_method;
    if (!resolvedMethod || (isNonNigerian && resolvedMethod === 'NIGERIA_BANK')) {
      if (creator.country === 'Nigeria') {
        resolvedMethod = 'NIGERIA_BANK';
      } else if (AFRICAN_MOBILE_MONEY_COUNTRIES.includes(creator.country)) {
        const pd = (creator.payment_details || {}) as any;
        if (pd.bank_name || pd.bankName || pd.routing_number || pd.routingNumber) {
          resolvedMethod = (pd.routing_number || pd.routingNumber)?.length === 9 ? 'ACH' : 'WIRE';
        } else {
          resolvedMethod = 'MOBILE_MONEY';
        }
      } else if (creator.country === 'United States') {
        resolvedMethod = 'ACH';
      } else {
        const pd = (creator.payment_details || {}) as any;
        resolvedMethod = (pd.routing_number || pd.routingNumber)?.length === 9 ? 'ACH' : 'WIRE';
      }
    }

    if (resolvedMethod === 'PAYPAL' || (resolvedMethod as any) === 'WISE') {
      throw new Error(
        'Wise and PayPal have been discontinued as payout methods. Please update your payout details in Settings to Local Bank Transfer, African Mobile Money, or US ACH / Wire before requesting a payout.'
      );
    }

    let resolvedDestination = (paymentDestination || '').trim();
    if (isNonNigerian && (resolvedDestination.includes('NUBAN:') || resolvedDestination.includes('Nigerian'))) {
      resolvedDestination = '';
    }

    if (!resolvedDestination && creator.payment_details) {
      const pd = creator.payment_details;
      if (resolvedMethod === 'NIGERIA_BANK' && !isNonNigerian) {
        const b = pd.nigerian_bank_name || 'Nigerian Bank';
        const num = pd.nigerian_account_number;
        const name = pd.nigerian_account_name;
        if (num) resolvedDestination = `${b} - NUBAN: ${num}${name ? ` (${name})` : ''}`;
      } else if (resolvedMethod === 'MOBILE_MONEY') {
        const prov =
          (pd as any).mobile_money_provider || (pd as any).mobileNetwork ||
          (pd as any).mobileMoneyProvider || (pd as any).provider || 'M-Pesa';
        const phone =
          (pd as any).mobile_money_phone || (pd as any).mobileNumber || (pd as any).mobile_number ||
          (pd as any).mobileMoneyPhone || (pd as any).phone || (pd as any).phoneNumber;
        const name =
          (pd as any).mobile_money_account_name || (pd as any).mobileMoneyAccountName ||
          (pd as any).beneficiary_name || (pd as any).beneficiaryName || (pd as any).account_name || (pd as any).accountName ||
          creator.display_name;
        if (phone) resolvedDestination = `${prov} - ${phone}${name ? ` (${name})` : ''}`;
      } else if (resolvedMethod === 'ACH' || resolvedMethod === 'WIRE') {
        const parts = [];
        if (pd.bank_name) parts.push(pd.bank_name);
        if (pd.account_number) parts.push(`Acc: ${pd.account_number}`);
        if (pd.routing_number) parts.push(resolvedMethod === 'ACH' ? `Routing: ${pd.routing_number}` : `SWIFT/BIC: ${pd.routing_number}`);
        if (pd.beneficiary_name) parts.push(`Beneficiary: ${pd.beneficiary_name}`);
        if (parts.length > 0) resolvedDestination = parts.join(', ');
      }
    }

    if (!resolvedDestination) {
      throw new Error('Payout destination details are required. Please enter or save your account details.');
    }

    const eligibleSubmissions = stats.eligibleSubmissions;
    const amountUsd = eligibleSubmissions.reduce((sum, s) => sum + s.agreed_rate_usd, 0);
    const videoCount = eligibleSubmissions.length;
    const submissionIds = eligibleSubmissions.map((s) => s.id);

    const payoutId = ensureUuid();
    const now = new Date().toISOString();

    // 1. Atomic reservation: lock submissions to RESERVED
    for (const subId of submissionIds) {
      const sub = this.data.submissions.find((s) => s.id === subId);
      if (sub) {
        sub.payout_status = 'RESERVED';
        sub.payout_id = payoutId;
        sub.updated_at = now;
        this.syncSubmissionToSupabase(sub);
      }
    }

    // 2. Create payout record scoped to pinkroom_pages
    const payout: PayoutRequest = {
      id: payoutId,
      platform_id: PLATFORM_ID,
      creator_id: creatorId,
      creator_name: creator.display_name,
      creator_email: creator.email,
      amount_usd: amountUsd,
      video_count: videoCount,
      status: 'REQUESTED',
      payment_method: resolvedMethod,
      payment_destination: resolvedDestination,
      submission_ids: submissionIds,
      requested_at: now,
    };
    this.data.payout_requests.unshift(payout);
    this.syncPayoutToSupabase(payout);

    // 3. Ledger reservation entry
    const reserveEntry: EarningsLedgerEntry = {
      id: ensureUuid(),
      platform_id: PLATFORM_ID,
      creator_id: creatorId,
      payout_id: payoutId,
      type: 'RESERVED',
      amount_usd: -amountUsd,
      description: `Reserved for page-turning payout request #${payoutId} (${videoCount} approved videos)`,
      created_at: now,
    };
    this.data.earnings_ledger.push(reserveEntry);
    this.syncLedgerToSupabase(reserveEntry);

    const currency = getLocalCurrency(creator.country, resolvedMethod);
    const localFx = formatLocalFx(amountUsd, currency);
    const fxNotice = currency.code !== 'USD' ? ` (${localFx})` : '';

    this.createNotification({
      user_id: creatorId,
      title: 'Page-Turning Payout Request Submitted',
      message: `Your payout request for $${amountUsd.toFixed(2)} USD${fxNotice} (${videoCount} page-turning videos) has been submitted. Bank processing timeframe: up to 3 working days.`,
      type: 'PAYOUT',
      link: '/creator/payouts',
    });

    this.notifyAdmins({
      title: `New Page-Turning Payout Request: ${creator.display_name}`,
      message: `${creator.display_name} requested a payout of $${amountUsd.toFixed(2)} USD${fxNotice} for ${videoCount} approved page-turning videos via ${resolvedMethod}.`,
      type: 'PAYOUT',
      link: '/admin/payouts',
    });

    this.save();
    return payout;
  }

  confirmPayoutPaid(payoutId: string, paymentReference: string, adminUser: Profile): PayoutRequest {
    const payout = this.data.payout_requests.find((p) => p.id === payoutId && p.platform_id === PLATFORM_ID);
    if (!payout) throw new Error('Payout request not found.');
    if (payout.status === 'PAID') throw new Error('Payout is already confirmed as paid.');

    if (!paymentReference || paymentReference.trim().length === 0) {
      throw new Error('A valid bank transaction reference or payment identifier is strictly required.');
    }

    const now = new Date().toISOString();
    payout.status = 'PAID';
    payout.payment_reference = paymentReference.trim();
    payout.processed_at = now;

    // Permanently mark submissions as PAID
    for (const subId of payout.submission_ids) {
      const sub = this.getSubmissionById(subId);
      if (sub) {
        sub.payout_status = 'PAID';
        sub.updated_at = now;
        this.syncSubmissionToSupabase(sub);
      }
    }

    // Ledger PAID entry
    const paidEntry: EarningsLedgerEntry = {
      id: ensureUuid(),
      platform_id: PLATFORM_ID,
      creator_id: payout.creator_id,
      payout_id: payout.id,
      type: 'PAID',
      amount_usd: payout.amount_usd,
      description: `Disbursed via ${payout.payment_method} (Ref: ${paymentReference.trim()})`,
      created_at: now,
    };
    this.data.earnings_ledger.push(paidEntry);
    this.syncLedgerToSupabase(paidEntry);

    const creator = this.getProfileById(payout.creator_id);
    const currency = getLocalCurrency(creator?.country, payout.payment_method);
    const localFx = formatLocalFx(payout.amount_usd, currency);
    const fxNotice = currency.code !== 'USD' ? ` (${localFx})` : '';

    this.createNotification({
      user_id: payout.creator_id,
      title: 'Page-Turning Payout Completed',
      message: `Your payout request #${payout.id} for $${payout.amount_usd.toFixed(2)} USD${fxNotice} has been paid! Reference: ${paymentReference.trim()}. Please allow up to 3 working days for your bank to settle the deposit.`,
      type: 'PAYOUT',
      link: '/creator/payouts',
    });

    this.save();
    this.syncPayoutToSupabase(payout);
    return payout;
  }

  markPayoutProcessing(payoutId: string, adminUser: Profile): PayoutRequest {
    const payout = this.data.payout_requests.find((p) => p.id === payoutId && p.platform_id === PLATFORM_ID);
    if (!payout) throw new Error('Payout request not found.');
    payout.status = 'PROCESSING';
    this.save();
    this.syncPayoutToSupabase(payout);
    return payout;
  }

  cancelOrFailPayout(payoutId: string, reason: string, adminUser: Profile, isFailed = false): PayoutRequest {
    const payout = this.data.payout_requests.find((p) => p.id === payoutId && p.platform_id === PLATFORM_ID);
    if (!payout) throw new Error('Payout request not found.');
    if (payout.status === 'PAID') throw new Error('Cannot cancel a payout that has already been confirmed as paid.');

    const now = new Date().toISOString();
    payout.status = isFailed ? 'FAILED' : 'CANCELLED';
    payout.failure_reason = reason.trim();
    payout.processed_at = now;

    // Release reserved submissions safely back to UNPAID
    for (const subId of payout.submission_ids) {
      const sub = this.getSubmissionById(subId);
      if (sub && sub.payout_status === 'RESERVED') {
        sub.payout_status = 'UNPAID';
        sub.payout_id = undefined;
        sub.updated_at = now;
        this.syncSubmissionToSupabase(sub);
      }
    }

    // Release reservation in ledger
    const releaseEntry: EarningsLedgerEntry = {
      id: ensureUuid(),
      platform_id: PLATFORM_ID,
      creator_id: payout.creator_id,
      payout_id: payout.id,
      type: 'RELEASED',
      amount_usd: payout.amount_usd,
      description: `Released reservation for ${payout.status} payout #${payout.id}: ${reason.trim()}`,
      created_at: now,
    };
    this.data.earnings_ledger.push(releaseEntry);
    this.syncLedgerToSupabase(releaseEntry);

    this.createNotification({
      user_id: payout.creator_id,
      title: `Payout Request ${payout.status}`,
      message: `Your page-turning payout request #${payout.id} was ${payout.status.toLowerCase()}. Reason: ${reason.trim()}. Your approved video credits have been safely released back to your available balance.`,
      type: 'PAYOUT',
      link: '/creator/payouts',
    });

    this.save();
    this.syncPayoutToSupabase(payout);
    return payout;
  }

  refundPayout(payoutId: string, reason: string, adminUser: Profile): PayoutRequest {
    const payout = this.data.payout_requests.find((p) => p.id === payoutId && p.platform_id === PLATFORM_ID);
    if (!payout) throw new Error('Payout request not found.');

    if (payout.status !== 'PAID') {
      throw new Error('Only completed/paid payouts can be refunded.');
    }

    if (!reason || reason.trim().length === 0) {
      throw new Error('A refund reason is required to process a payout refund.');
    }

    const now = new Date().toISOString();
    payout.status = 'REFUNDED';
    payout.failure_reason = reason.trim();
    payout.processed_at = now;

    // Reset all associated submissions back to UNPAID so creator can request payout again
    for (const subId of payout.submission_ids) {
      const sub = this.getSubmissionById(subId);
      if (sub) {
        sub.payout_status = 'UNPAID';
        sub.payout_id = undefined;
        sub.updated_at = now;
        this.syncSubmissionToSupabase(sub);
      }
    }

    // Record ledger RELEASED entry for accounting balance
    const refundEntry: EarningsLedgerEntry = {
      id: ensureUuid(),
      platform_id: PLATFORM_ID,
      creator_id: payout.creator_id,
      payout_id: payout.id,
      type: 'RELEASED',
      amount_usd: payout.amount_usd,
      description: `Refunded completed payout #${payout.id}: ${reason.trim()}`,
      created_at: now,
    };
    this.data.earnings_ledger.push(refundEntry);
    this.syncLedgerToSupabase(refundEntry);

    // Notify creator
    this.createNotification({
      user_id: payout.creator_id,
      title: 'Payout Refunded & Balance Restored',
      message: `Payout #${payout.id} for $${payout.amount_usd.toFixed(2)} USD was refunded by studio admin: ${reason.trim()}. Your approved videos and funds have been restored to your available balance.`,
      type: 'PAYOUT',
      link: '/creator/payouts',
    });

    this.recordAuditEvent({
      platform_id: PLATFORM_ID,
      actor_id: adminUser.id,
      actor_name: adminUser.display_name,
      action: 'REFUND_PAYOUT',
      target_type: 'PAYOUT',
      target_id: payoutId,
      details: { reason: reason.trim(), amount_usd: payout.amount_usd, previous_status: 'PAID' },
    });

    this.save();
    this.syncPayoutToSupabase(payout);
    return payout;
  }

  // ==========================================
  // NOTIFICATIONS & AUDIT
  // ==========================================
  createNotification(
    notif: Omit<NotificationItem, 'id' | 'created_at' | 'is_read' | 'platform_id'>,
    options?: { skipEmail?: boolean }
  ): NotificationItem {
    const id = ensureUuid();
    const item: NotificationItem = {
      ...notif,
      id,
      platform_id: PLATFORM_ID,
      is_read: false,
      created_at: new Date().toISOString(),
    };
    this.data.notifications.unshift(item);
    this.save();

    if (options?.skipEmail) {
      return item;
    }

    // Trigger transactional email
    const recipient = this.getProfileById(notif.user_id);
    const isAdminTarget =
      notif.user_id === 'admin-001' ||
      notif.user_id === 'admin' ||
      notif.user_id === '694d15ea-ff2c-43ff-967d-80b7817534a8' ||
      notif.user_id === 'c0000000-0000-4000-8000-000000000001' ||
      recipient?.role === 'ADMIN';

    if (isAdminTarget) {
      sendNotificationEmail({
        to: ADMIN_NOTIFICATION_EMAILS,
        recipientName: 'Admin',
        type: notif.type,
        title: notif.title,
        message: notif.message,
        link: notif.link,
      }).catch((err) => {
        console.warn('[Pages DB] Admin email dispatch warning:', err);
      });
    } else {
      if (recipient && recipient.email) {
        sendNotificationEmail({
          to: recipient.email,
          recipientName: recipient.display_name,
          type: notif.type,
          title: notif.title,
          message: notif.message,
          link: notif.link,
        }).catch((err) => {
          console.warn('[Pages DB] Email dispatch warning:', err);
        });
      }
    }

    return item;
  }

  notifyAdmins(payload: {
    title: string;
    message: string;
    type?: 'REVIEW' | 'PAYOUT' | 'SYSTEM';
    link?: string;
  }): void {
    // 1. In-app notifications for all registered admin profiles
    const adminProfiles = (this.data.profiles || []).filter((p) => p.role === 'ADMIN');
    for (const admin of adminProfiles) {
      const item: NotificationItem = {
        id: ensureUuid(),
        user_id: admin.id,
        platform_id: PLATFORM_ID,
        title: payload.title,
        message: payload.message,
        type: payload.type === 'REVIEW' || payload.type === 'PAYOUT' ? payload.type : 'SYSTEM',
        link: payload.link || '/admin/submissions',
        is_read: false,
        created_at: new Date().toISOString(),
      };
      this.data.notifications.unshift(item);
    }
    this.save();

    // 2. Immediate transactional email to all configured admin email inboxes
    sendNotificationEmail({
      to: ADMIN_NOTIFICATION_EMAILS,
      recipientName: 'Admin',
      type: payload.type || 'GENERAL',
      title: payload.title,
      message: payload.message,
      link: payload.link || '/admin/submissions',
    }).catch((err) => {
      console.warn('[Pages DB] notifyAdmins email dispatch warning:', err);
    });
  }

  getNotifications(userId: string): NotificationItem[] {
    this.reload();

    const notifs = (this.data.notifications || []).filter(
      (n) => n.user_id === userId && n.platform_id === PLATFORM_ID
    );

    // Ensure verified creators see their congratulatory notification bell item in UI without side-effect mutations or email spam
    const profile = this.getProfileById(userId);
    if (profile && profile.role === 'CREATOR' && profile.sample_status === 'APPROVED') {
      const hasVerifiedNotif = notifs.some(
        (n) => (n.title.includes('Verified') || n.title.includes('Audition'))
      );
      if (!hasVerifiedNotif) {
        notifs.unshift({
          id: `verified-badge-${userId}`,
          user_id: userId,
          platform_id: PLATFORM_ID,
          title: 'Audition Approved — Verified Creator Badge Added',
          message:
            'Congratulations! You are now an official Verified Creator. Your audition sample has been approved, and your official Verified Creator Badge is now live beside your name across the platform.',
          type: 'REVIEW',
          link: '/creator',
          is_read: true,
          created_at: profile.created_at || new Date().toISOString(),
        });
      }
    }

    return notifs.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  markNotificationRead(id: string, userId?: string): void {
    const notif = this.data.notifications.find(
      (n) => n.id === id && (!userId || n.user_id === userId)
    );
    if (notif) {
      notif.is_read = true;
      this.save();
    }
  }

  markAllNotificationsRead(userId: string): void {
    let changed = false;
    for (const notif of this.data.notifications) {
      if (notif.user_id === userId && notif.platform_id === PLATFORM_ID && !notif.is_read) {
        notif.is_read = true;
        changed = true;
      }
    }
    if (changed) {
      this.save();
    }
  }

  getAllNotifications(limit = 100): Array<NotificationItem & { recipient_name?: string; recipient_email?: string }> {
    this.reload();
    return (this.data.notifications || [])
      .filter((n) => n.platform_id === PLATFORM_ID)
      .slice(0, limit)
      .map((n) => {
        const recipient = this.getProfileById(n.user_id);
        return {
          ...n,
          recipient_name: recipient?.display_name || (n.user_id.startsWith('admin') ? 'Admin' : 'Creator'),
          recipient_email: recipient?.email || '',
        };
      });
  }

  // Supabase sync helpers
  public async syncSubmissionToSupabase(sub: Submission) {
    try {
      const payload: any = {
        id: ensureUuid(sub.id),
        platform_id: sub.platform_id || PLATFORM_ID,
        creator_id: ensureUuid(sub.creator_id),
        title: sub.title,
        category: sub.category || 'PAGE_TURNING',
        duration_seconds: Math.round(sub.duration_seconds || 0),
        file_url: sub.file_url,
        file_name: sub.file_name || 'page_turning.mp4',
        file_size_bytes: sub.file_size_bytes || 0,
        status: sub.status,
        agreed_rate_usd: sub.agreed_rate_usd !== undefined ? Number(sub.agreed_rate_usd) : (sub.is_not_faceless ? 50.0 : RATE_PER_VIDEO_USD),
        payout_status: sub.payout_status || 'UNPAID',
        payout_id: sub.payout_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sub.payout_id) ? sub.payout_id : null,
        notes: sub.notes || null,
        rejection_reason: sub.rejection_reason || null,
        revision_notes: sub.revision_notes || null,
        version_number: sub.version_number || 1,
        is_sample: Boolean(sub.is_sample),
        parent_submission_id: sub.parent_submission_id || null,
        is_not_faceless: Boolean((sub as any).is_not_faceless),
        is_office_bonus: Boolean((sub as any).is_office_bonus),
        bonus_amount_usd: (sub as any).bonus_amount_usd || ((sub as any).is_not_faceless ? 40.0 : 0),
        created_at: sub.created_at || new Date().toISOString(),
        updated_at: sub.updated_at || new Date().toISOString(),
      };
      const { error } = await supabaseAdmin.from('submissions').upsert(payload, { onConflict: 'id' });
      if (error) {
        console.warn('[Pages DB] Submission Supabase sync error:', error);
      }
    } catch (e) {
      console.warn('[Pages DB] Submission sync warning:', e);
    }
  }

  public async syncSubmissionVersionToSupabase(version: SubmissionVersion) {
    try {
      const { error } = await supabaseAdmin.from('submission_versions').upsert(
        {
          id: ensureUuid(version.id),
          submission_id: ensureUuid(version.submission_id),
          version_number: version.version_number,
          file_url: version.file_url,
          duration_seconds: Math.round(version.duration_seconds || 0),
          notes: version.notes || null,
          created_at: version.created_at,
        },
        { onConflict: 'id' }
      );
      if (error) {
        console.warn('[Pages DB] SubmissionVersion Supabase sync error:', error);
      }
    } catch (e) {
      console.warn('[Pages DB] Version sync warning:', e);
    }
  }

  public async syncProfileToSupabase(profile: Profile) {
    try {
      // Supabase profiles table check constraint: profiles_payment_method_check ('WISE', 'PAYPAL', 'ACH', 'WIRE', 'NIGERIA_BANK')
      const ALLOWED_SUPABASE_PAYMENT_METHODS = ['WISE', 'PAYPAL', 'ACH', 'WIRE', 'NIGERIA_BANK'];
      const supabasePaymentMethod =
        profile.payment_method && ALLOWED_SUPABASE_PAYMENT_METHODS.includes(profile.payment_method)
          ? profile.payment_method
          : null;

      const enhancedPaymentDetails: any = {
        ...(profile.payment_details || {}),
        ...(profile.payment_method ? { payment_method: profile.payment_method, method: profile.payment_method } : {}),
      };

      if (profile.referral_code) {
        enhancedPaymentDetails.referral_code = profile.referral_code;
      }
      if (profile.referred_by_id) {
        enhancedPaymentDetails.referred_by_id = profile.referred_by_id;
      }

      const isBanned = Boolean(profile.is_banned) || isUserBlacklisted(profile.id) || isEmailBlacklisted(profile.email);
      if (isBanned) {
        (enhancedPaymentDetails as any).is_banned = true;
        (enhancedPaymentDetails as any).banned_at = profile.banned_at || new Date().toISOString();
        (enhancedPaymentDetails as any).ban_reason = profile.ban_reason || 'Permanent platform ban and blacklisting';
      } else {
        delete (enhancedPaymentDetails as any).is_banned;
        delete (enhancedPaymentDetails as any).banned_at;
        delete (enhancedPaymentDetails as any).ban_reason;
      }

      const { error } = await supabaseAdmin.from('profiles').upsert(
        {
          id: ensureUuid(profile.id),
          email: profile.email,
          display_name: profile.display_name,
          role: profile.role,
          country: profile.country,
          avatar_url: profile.avatar_url || null,
          bio: profile.bio || null,
          date_of_birth: profile.date_of_birth || null,
          password: profile.password || null,
          preferred_category: profile.preferred_category || 'PAGE_TURNING',
          sample_status: isBanned ? 'REJECTED' : (profile.sample_status || 'NOT_SUBMITTED'),
          sample_submission_id: profile.sample_submission_id ? ensureUuid(profile.sample_submission_id) : null,
          sample_review_notes: profile.sample_review_notes || null,
          payment_method: supabasePaymentMethod,
          payment_details: enhancedPaymentDetails,
          agreement_signed: profile.agreement_signed ?? true,
          agreement_signed_at: profile.agreement_signed_at || null,
          agreement_signature_name: profile.agreement_signature_name || null,
        },
        { onConflict: 'id' }
      );
      if (error) {
        console.warn('[Pages DB] Profile Supabase sync error:', error);
      }
    } catch (e) {
      console.warn('[Pages DB] Profile sync warning:', e);
    }
  }

  private async syncPayoutToSupabase(payout: PayoutRequest) {
    try {
      await supabaseAdmin.from('payout_requests').upsert(
        {
          id: ensureUuid(payout.id),
          platform_id: PLATFORM_ID,
          creator_id: ensureUuid(payout.creator_id),
          creator_name: payout.creator_name,
          creator_email: payout.creator_email,
          amount_usd: payout.amount_usd,
          video_count: payout.video_count,
          status: payout.status,
          payment_method: payout.payment_method,
          payment_destination: payout.payment_destination,
          submission_ids: payout.submission_ids || [],
          payment_reference: payout.payment_reference || null,
          failure_reason: payout.failure_reason || null,
          requested_at: payout.requested_at,
          processed_at: payout.processed_at || null,
        },
        { onConflict: 'id' }
      );
    } catch (e) {
      console.warn('[Pages DB] Payout sync warning:', e);
    }
  }

  private async syncLedgerToSupabase(entry: EarningsLedgerEntry) {
    try {
      await supabaseAdmin.from('earnings_ledger').upsert(
        {
          id: ensureUuid(entry.id),
          platform_id: PLATFORM_ID,
          creator_id: ensureUuid(entry.creator_id),
          submission_id: entry.submission_id ? ensureUuid(entry.submission_id) : null,
          payout_id: entry.payout_id ? ensureUuid(entry.payout_id) : null,
          type: entry.type,
          amount_usd: entry.amount_usd,
          description: entry.description,
          created_at: entry.created_at,
        },
        { onConflict: 'id' }
      );
    } catch (e) {
      console.warn('[Pages DB] Ledger sync warning:', e);
    }
  }

  getSettings(): PlatformSettings {
    this.reload();
    return this.data.settings || DEFAULT_SETTINGS;
  }

  updateSettings(updates: Partial<PlatformSettings>, adminUser?: Profile): PlatformSettings {
    this.reload();
    this.data.settings = { ...DEFAULT_SETTINGS, ...this.data.settings, ...updates };
    this.save();
    if (adminUser) {
      this.createAuditEvent({
        platform_id: PLATFORM_ID,
        actor_id: adminUser.id,
        actor_name: adminUser.display_name,
        action: 'SETTINGS_UPDATED',
        target_type: 'SYSTEM',
        target_id: PLATFORM_ID,
        details: updates,
      });
    }
    return this.data.settings;
  }

  createAuditEvent(event: Omit<AuditEvent, 'id' | 'created_at'>): AuditEvent {
    const id = ensureUuid();
    const item: AuditEvent = {
      ...event,
      id,
      created_at: new Date().toISOString(),
    };
    if (!this.data.audit_events) this.data.audit_events = [];
    this.data.audit_events.unshift(item);
    this.save();
    return item;
  }

  recordAuditEvent(event: Omit<AuditEvent, 'id' | 'created_at'>): AuditEvent {
    return this.createAuditEvent(event);
  }

  getGuidelineSamples(): GuidelineSample[] {
    this.reload();
    return (this.data.guideline_samples || [])
      .filter((g) => g.platform_id === PLATFORM_ID || g.category === 'PAGE_TURNING')
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
  }

  createGuidelineSample(sample: Omit<GuidelineSample, 'id' | 'created_at' | 'platform_id'>): GuidelineSample {
    const id = ensureUuid();
    const item: GuidelineSample = {
      ...sample,
      id,
      platform_id: PLATFORM_ID,
      category: 'PAGE_TURNING',
      created_at: new Date().toISOString(),
    };
    if (!this.data.guideline_samples) this.data.guideline_samples = [];
    this.data.guideline_samples.unshift(item);
    this.save();
    this.syncGuidelineSampleToSupabase(item);
    return item;
  }

  public async syncGuidelineSampleToSupabase(sample: GuidelineSample) {
    try {
      const payload: any = {
        id: ensureUuid(sample.id),
        platform_id: PLATFORM_ID,
        title: sample.title,
        description: sample.description,
        video_url: sample.video_url,
        file_name: sample.file_name,
        duration_seconds: sample.duration_seconds,
        category: 'PAGE_TURNING',
        uploaded_by:
          sample.uploaded_by &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sample.uploaded_by)
            ? sample.uploaded_by
            : null,
        created_at: sample.created_at,
      };
      await supabaseAdmin.from('guideline_samples').upsert(payload, { onConflict: 'id' });
    } catch (err) {
      console.warn('[Pages DB] Supabase guideline sample sync exception:', err);
    }
  }

  deleteGuidelineSample(id: string, adminUser?: Profile): boolean {
    if (!this.data.guideline_samples) return false;
    const initialLen = this.data.guideline_samples.length;
    this.data.guideline_samples = this.data.guideline_samples.filter((g) => g.id !== id);
    const deleted = this.data.guideline_samples.length !== initialLen;
    if (deleted) {
      this.save();
    }
    try {
      supabaseAdmin.from('guideline_samples').delete().eq('id', id);
    } catch { }
    if (adminUser) {
      this.createAuditEvent({
        platform_id: PLATFORM_ID,
        actor_id: adminUser.id,
        actor_name: adminUser.display_name,
        action: 'GUIDELINE_SAMPLE_DELETED',
        target_type: 'GUIDELINE_SAMPLE',
        target_id: id,
        details: { sampleId: id },
      });
    }
    return true;
  }

  getPayoutRequests(filters?: { creatorId?: string; status?: PayoutStatus }): PayoutRequest[] {
    this.reload();
    return this.data.payout_requests
      .filter((p) => {
        if (p.platform_id !== PLATFORM_ID) return false;
        if (
          p.creator_name?.includes('Test Rules ASMRtist') ||
          p.creator_name?.includes('Cancel Test Creator') ||
          p.creator_name?.includes('Audition New Creator') ||
          p.creator_name?.includes('Chat Support Creator') ||
          p.creator_email?.endsWith('@creator.io') ||
          p.creator_email?.includes('test_') ||
          p.payment_reference === 'WIRE-US-9823411'
        ) return false;
        if (filters?.creatorId && p.creator_id !== filters.creatorId) return false;
        if (filters?.status && p.status !== filters.status) return false;
        return true;
      })
      .sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime());
  }

  getEarningsLedger(creatorId?: string): EarningsLedgerEntry[] {
    this.reload();
    return this.data.earnings_ledger
      .filter((l) => (!creatorId || l.creator_id === creatorId) && l.platform_id === PLATFORM_ID)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  getAuditEvents(): AuditEvent[] {
    this.reload();
    return (this.data.audit_events || [])
      .filter((a) => a.platform_id === PLATFORM_ID)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  // ==========================================
  // CREATOR 30-SECOND AUDITION SAMPLE WORKFLOW
  // ==========================================
  submitCreatorSample(
    creatorId: string,
    sampleData: {
      id?: string;
      file_url: string;
      file_name: string;
      file_size_bytes: number;
      duration_seconds: number;
      notes?: string;
      storage_provider?: StorageProvider;
      storage_key?: string;
      upload_status?: UploadStatus;
      processing_status?: ProcessingStatus;
    }
  ): { profile: Profile; submission: Submission } {
    const creator = this.getProfileById(creatorId);
    if (!creator) throw new Error('Creator profile not found.');

    const subId = sampleData.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sampleData.id)
      ? sampleData.id
      : ensureUuid();

    const creatorName = creator.display_name?.trim() || 'Creator';
    let sampleFileName = sampleData.file_name || 'audition_sample.mp4';
    if (!sampleFileName.toLowerCase().startsWith(creatorName.toLowerCase())) {
      sampleFileName = `${creatorName} - ${sampleFileName}`;
    }

    // Idempotency: check if submission exists
    const existing = this.data.submissions.find((s) => s.id === subId);
    if (existing) {
      Object.assign(existing, {
        file_url: sampleData.file_url,
        file_name: sampleFileName,
        file_size_bytes: sampleData.file_size_bytes,
        duration_seconds: sampleData.duration_seconds,
        notes: sampleData.notes || existing.notes,
        storage_provider: sampleData.storage_provider || existing.storage_provider || 'hostinger',
        storage_key: sampleData.storage_key || sampleData.file_url,
        upload_status: sampleData.upload_status || 'COMPLETED',
        processing_status: sampleData.processing_status || 'READY',
        updated_at: new Date().toISOString(),
      });
      creator.sample_status = 'PENDING_REVIEW';
      creator.sample_submission_id = subId;
      this.save();
      this.syncSubmissionToSupabase(existing);
      this.syncProfileToSupabase(creator);
      return { profile: creator, submission: existing };
    }

    const defaultProvider: StorageProvider = process.env.STORAGE_PROVIDER === 'supabase' ? 'supabase' : 'hostinger';
    const submission: Submission = {
      id: subId,
      platform_id: PLATFORM_ID,
      creator_id: creator.id,
      creator_name: creatorName,
      creator_email: creator.email,
      title: `${creatorName} - 30s Audition Sample`,
      category: 'PAGE_TURNING',
      duration_seconds: sampleData.duration_seconds,
      file_url: sampleData.file_url,
      file_name: sampleFileName,
      file_size_bytes: sampleData.file_size_bytes,
      storage_provider: sampleData.storage_provider || defaultProvider,
      storage_key: sampleData.storage_key || sampleData.file_url,
      upload_status: sampleData.upload_status || 'COMPLETED',
      processing_status: sampleData.processing_status || 'READY',
      status: 'UNDER_REVIEW',
      agreed_rate_usd: 1.0, // $1.00 audition bonus upon approval
      payout_status: 'UNPAID',
      is_sample: true,
      notes: sampleData.notes,
      version_number: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    this.data.submissions.unshift(submission);
    const ver1: SubmissionVersion = {
      id: ensureUuid(),
      submission_id: subId,
      version_number: 1,
      file_url: submission.file_url,
      file_name: submission.file_name,
      file_size_bytes: submission.file_size_bytes,
      duration_seconds: submission.duration_seconds,
      notes: submission.notes,
      created_at: submission.created_at,
    };
    this.data.submission_versions.push(ver1);

    creator.sample_status = 'PENDING_REVIEW';
    creator.sample_submission_id = subId;
    this.save();
    this.syncSubmissionToSupabase(submission);
    this.syncSubmissionVersionToSupabase(ver1);
    this.syncProfileToSupabase(creator);

    this.createNotification({
      user_id: creator.id,
      title: '30-Second Audition Sample Submitted',
      message: 'Your 30-second audition sample has been received. Once approved, you will earn a $1.00 bonus deposited directly to your payout account!',
      type: 'REVIEW',
      link: '/creator/upload',
    }, { skipEmail: true });

    this.notifyAdmins({
      title: `Audition Sample Submitted: ${creator.display_name}`,
      message: `${creator.display_name} (${creator.email}) has submitted a 30-second page-turning audition sample for review.`,
      type: 'REVIEW',
      link: '/admin/submissions',
    });

    return { profile: creator, submission };
  }

  async submitCreatorSampleAsync(
    creatorId: string,
    sampleData: {
      id?: string;
      file_url: string;
      file_name: string;
      file_size_bytes: number;
      duration_seconds: number;
      notes?: string;
      storage_provider?: StorageProvider;
      storage_key?: string;
      upload_status?: UploadStatus;
      processing_status?: ProcessingStatus;
    }
  ): Promise<{ profile: Profile; submission: Submission }> {
    await this.getProfileByIdAsync(creatorId);
    const res = this.submitCreatorSample(creatorId, sampleData);
    const ver = this.data.submission_versions.find(
      (v) => v.submission_id === res.submission.id && v.version_number === 1
    );
    await Promise.allSettled([
      this.syncSubmissionToSupabase(res.submission),
      this.syncProfileToSupabase(res.profile),
      ver ? this.syncSubmissionVersionToSupabase(ver) : Promise.resolve(),
      sendNotificationEmail({
        to: ADMIN_NOTIFICATION_EMAILS,
        recipientName: 'Admin',
        type: 'REVIEW',
        title: `Audition Sample Submitted: ${res.profile.display_name}`,
        message: `${res.profile.display_name} (${res.profile.email}) has submitted a 30-second page-turning audition sample for review.`,
        link: '/admin/submissions',
      }),
      res.profile.email
        ? sendNotificationEmail({
          to: res.profile.email,
          recipientName: res.profile.display_name || 'Creator',
          type: 'REVIEW',
          title: '30-Second Audition Sample Submitted',
          message:
            'Your 30-second audition sample has been received and is currently under review by our administration team. You will receive an email as soon as your sample is reviewed.',
          link: '/creator/upload',
        })
        : Promise.resolve(),
    ]);
    return res;
  }

  approveCreatorSample(creatorId: string, adminUser: Profile, notes?: string): Profile {
    const creator = this.getProfileById(creatorId);
    if (!creator) throw new Error('Creator not found.');

    creator.sample_status = 'APPROVED';
    creator.sample_review_notes =
      notes || 'Audition meets quality guidelines. You may now produce and upload the 8 full paid videos ($40 each).';

    // Update all sample submissions for this creator to APPROVED with $1.00 reward
    const sampleSubs = this.data.submissions.filter(
      (s) => s.creator_id === creator.id && s.is_sample && s.platform_id === PLATFORM_ID
    );
    for (const sub of sampleSubs) {
      sub.status = 'APPROVED';
      sub.agreed_rate_usd = 1.0;
      sub.updated_at = new Date().toISOString();
      this.syncSubmissionToSupabase(sub);

      this.createNotification({
        user_id: creator.id,
        title: 'Audition Approved — Verified Creator Badge Added',
        message:
          'Congratulations! You are now an official Verified Creator. Your 30-second audition sample meets our page-turning quality standard! Your official Verified Creator Badge is live beside your name, and your full production portal is unlocked.',
        type: 'REVIEW',
        link: '/creator/upload',
      });
    }

    this.createAuditEvent({
      platform_id: PLATFORM_ID,
      actor_id: adminUser.id,
      actor_name: adminUser.display_name,
      action: 'APPROVE_SUBMISSION',
      target_type: 'PROFILE',
      target_id: creator.id,
      details: { sample_submission_id: creator.sample_submission_id, notes },
    });

    this.save();
    this.syncProfileToSupabase(creator);
    return creator;
  }

  rejectCreatorSample(creatorId: string, adminUser: Profile, reason: string, isRevision: boolean = true): Profile {
    const creator = this.getProfileById(creatorId);
    if (!creator) throw new Error('Creator not found.');

    creator.sample_status = isRevision ? 'REVISION_REQUESTED' : 'REJECTED';
    creator.sample_review_notes = reason;

    // Update all sample submissions for this creator
    const sampleSubs = this.data.submissions.filter(
      (s) => s.creator_id === creator.id && s.is_sample && s.platform_id === PLATFORM_ID
    );
    for (const sub of sampleSubs) {
      sub.status = isRevision ? 'REVISION_REQUESTED' : 'REJECTED';
      sub.revision_notes = reason;
      sub.updated_at = new Date().toISOString();
      this.syncSubmissionToSupabase(sub);
    }

    this.createNotification({
      user_id: creator.id,
      title: isRevision ? 'Audition Sample Revision Requested' : 'Audition Sample Rejected',
      message: reason,
      type: 'REVIEW',
      link: '/creator/upload',
    });

    this.createAuditEvent({
      platform_id: PLATFORM_ID,
      actor_id: adminUser.id,
      actor_name: adminUser.display_name,
      action: isRevision ? 'REVISION_REQUESTED' : 'REJECT_SUBMISSION',
      target_type: 'PROFILE',
      target_id: creator.id,
      details: { sample_submission_id: creator.sample_submission_id, reason },
    });

    this.save();
    this.syncProfileToSupabase(creator);
    return creator;
  }

  markSamplePayoutPaid(creatorId: string, adminUser: Profile, paymentReference?: string) {
    const creator = this.getProfileById(creatorId);
    if (!creator) throw new Error('Creator not found.');

    const sampleSubs = this.data.submissions.filter(
      (s) => s.creator_id === creator.id && s.is_sample && s.status === 'APPROVED'
    );

    let paidAmount = 0;
    for (const sub of sampleSubs) {
      if (sub.payout_status !== 'PAID') {
        sub.payout_status = 'PAID';
        sub.agreed_rate_usd = 1.0;
        sub.updated_at = new Date().toISOString();
        paidAmount += 1.0;
        this.syncSubmissionToSupabase(sub);
      }
    }

    if (paidAmount === 0 && creator.sample_status === 'APPROVED') {
      paidAmount = 1.0;
    }

    const ref = paymentReference || `SMP-${Date.now()}`;
    const payMethod = creator.payment_method || 'Bank';
    const accNumber = (creator.payment_details as any)?.account_number;
    const ledgerEntry: EarningsLedgerEntry = {
      id: `sample_payout_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      platform_id: PLATFORM_ID,
      creator_id: creator.id,
      amount_usd: paidAmount > 0 ? paidAmount : 1.0,
      type: 'PAID',
      description: `Audition Sample $${(paidAmount > 0 ? paidAmount : 1.0).toFixed(2)} Bonus Paid Out to ${payMethod}${accNumber ? ` (*${String(accNumber).slice(-4)})` : ''} (Ref: ${ref})`,
      created_at: new Date().toISOString(),
    };
    if (!this.data.earnings_ledger) this.data.earnings_ledger = [];
    this.data.earnings_ledger.unshift(ledgerEntry);
    this.syncLedgerToSupabase(ledgerEntry);

    this.createNotification({
      user_id: creator.id,
      title: 'Audition Sample $1.00 Bonus Paid Out! 🎉',
      message: `Your $${(paidAmount > 0 ? paidAmount : 1.0).toFixed(2)} audition sample reward has been disbursed to your ${payMethod}! Reference: ${ref}`,
      type: 'PAYOUT',
      link: '/creator/payouts',
    });

    this.createAuditEvent({
      platform_id: PLATFORM_ID,
      actor_id: adminUser.id,
      actor_name: adminUser.display_name,
      action: 'PROCESS_PAYOUT',
      target_type: 'PROFILE',
      target_id: creator.id,
      details: {
        type: 'AUDITION_SAMPLE_BONUS',
        amount_usd: paidAmount > 0 ? paidAmount : 1.0,
        payment_reference: ref,
      },
    });

    this.save();
    return {
      success: true,
      paidAmount: paidAmount > 0 ? paidAmount : 1.0,
      creatorId: creator.id,
      stats: this.getCreatorStats(creator.id),
    };
  }

  getPlatformStats() {
    this.reload();
    const subs = this.data.submissions.filter((s) => s.platform_id === PLATFORM_ID);
    const totalSubmissions = subs.length;
    const totalFullVideos = subs.filter((s) => !s.is_sample).length;
    const totalSamples = subs.filter((s) => s.is_sample).length;
    const approved = subs.filter((s) => s.status === 'APPROVED').length;
    const approvedFullCount = subs.filter((s) => s.status === 'APPROVED' && !s.is_sample).length;
    const approvedSamplesCount = subs.filter((s) => s.status === 'APPROVED' && s.is_sample).length;
    const rejected = subs.filter((s) => s.status === 'REJECTED').length;
    const revision = subs.filter((s) => s.status === 'REVISION_REQUESTED').length;
    const pending = subs.filter((s) => ['SUBMITTED', 'UNDER_REVIEW'].includes(s.status)).length;
    const pendingFullCount = subs.filter(
      (s) => ['SUBMITTED', 'UNDER_REVIEW'].includes(s.status) && !s.is_sample
    ).length;
    const pendingSamplesCount = subs.filter(
      (s) => ['SUBMITTED', 'UNDER_REVIEW'].includes(s.status) && s.is_sample
    ).length;
    const totalRevisions = (this.data.submission_versions || []).length;

    const outstandingLiability = subs
      .filter((s) => s.status === 'APPROVED' && s.payout_status !== 'PAID' && !s.is_sample)
      .reduce((sum, s) => sum + (s.agreed_rate_usd || 0), 0);

    const platformPayouts = this.data.payout_requests.filter((p) => p.platform_id === PLATFORM_ID);
    const totalConfirmedPaid = platformPayouts
      .filter((p) => p.status === 'PAID')
      .reduce((sum, p) => sum + p.amount_usd, 0);

    const pendingPayoutRequests = platformPayouts.filter((p) =>
      ['REQUESTED', 'PROCESSING'].includes(p.status)
    ).length;

    const creatorCount = this.getPlatformCreators().length;

    const platformLedger = this.data.earnings_ledger.filter((l) => l.platform_id === PLATFORM_ID);
    const totalLedgerEntries = platformLedger.length;
    const platformAudit = this.data.audit_events.filter((a) => a.platform_id === PLATFORM_ID);
    const totalAuditEvents = platformAudit.length;

    return {
      totalSubmissions,
      totalFullVideos,
      totalSamples,
      totalRevisions,
      approvedCount: approved,
      approvedFullCount,
      approvedSamplesCount,
      pendingCount: pending,
      pendingFullCount,
      pendingSamplesCount,
      rejectedCount: rejected,
      revisionCount: revision,
      outstandingLiability,
      totalConfirmedPaid,
      pendingPayoutRequests,
      pendingTestimonialsCount: (this.data.testimonials || []).filter(
        (t) => t.status === 'PENDING'
      ).length,
      creatorCount,
      totalLedgerEntries,
      totalAuditEvents,
      unreadChatCount: (this.data.chat_messages || []).filter(
        (m) => !m.is_read && m.sender_role === 'CREATOR' && m.platform_id === PLATFORM_ID
      ).length,
      activeChatConversations: this.getChatConversations().length,
    };
  }

  // ==========================================
  // REAL-TIME CREATOR <-> ADMIN CHAT
  // ==========================================
  public async syncChatToSupabase(msg: ChatMessage) {
    try {
      const targetCreatorId = ensureUuid(msg.creator_id);
      const targetSenderId = (msg.sender_id === 'admin-001' || msg.sender_id === 'admin-unlymitedsoundz-001')
        ? '694d15ea-ff2c-43ff-967d-80b7817534a8'
        : ensureUuid(msg.sender_id);

      const creator = this.data.profiles.find((p) => p.id === targetCreatorId);
      if (creator) await this.syncProfileToSupabase(creator);
      const sender = this.data.profiles.find((p) => p.id === targetSenderId);
      if (sender) await this.syncProfileToSupabase(sender);

      const payload: any = {
        id: ensureUuid(msg.id),
        platform_id: PLATFORM_ID,
        creator_id: targetCreatorId,
        sender_id: targetSenderId,
        sender_name: msg.sender_name,
        sender_role: msg.sender_role,
        message: msg.message,
        is_read: Boolean(msg.is_read),
        created_at: msg.created_at,
      };
      const { error } = await supabaseAdmin.from('chat_messages').upsert(payload, { onConflict: 'id' });
      if (error) {
        console.error('[Pages DB] Failed to sync chat message to Supabase:', error);
      }
    } catch (err) {
      console.error('[Pages DB] Supabase chat sync exception:', err);
    }
  }

  getChatMessages(creatorId: string): ChatMessage[] {
    this.reload();
    if (!this.data.chat_messages) this.data.chat_messages = [];
    return this.data.chat_messages
      .filter((m) => m.creator_id === creatorId && m.platform_id === PLATFORM_ID)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  }

  getChatConversations(): { creator: Profile; lastMessage: ChatMessage; unreadCount: number }[] {
    this.reload();
    if (!this.data.chat_messages) this.data.chat_messages = [];

    // 1. Group existing pinkroom_pages messages by creator_id
    const pagesMessages = this.data.chat_messages.filter(
      (m) => m.platform_id === PLATFORM_ID
    );

    const messagesByCreator = new Map<string, ChatMessage[]>();
    for (const msg of pagesMessages) {
      if (!msg.creator_id) continue;
      const list = messagesByCreator.get(msg.creator_id) || [];
      list.push(msg);
      messagesByCreator.set(msg.creator_id, list);
    }

    const activeConvs: { creator: Profile; lastMessage: ChatMessage; unreadCount: number }[] = [];
    const seenCreatorIds = new Set<string>();

    for (const [creatorId, messages] of messagesByCreator.entries()) {
      if (messages.length === 0) continue;
      seenCreatorIds.add(creatorId);
      messages.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      const lastMessage = messages[messages.length - 1];
      const unreadCount = messages.filter((m) => !m.is_read && m.sender_role === 'CREATOR').length;

      let resolvedCreator: Profile | undefined = this.getProfileById(creatorId);
      if (!resolvedCreator) {
        resolvedCreator = this.data.profiles.find(
          (p) => p.id === creatorId || p.email.toLowerCase() === creatorId.toLowerCase()
        );
      }
      if (!resolvedCreator) {
        const sub = (this.data.submissions || []).find((s) => s.creator_id === creatorId);
        const payout = (this.data.payout_requests || []).find((pr) => pr.creator_id === creatorId);
        const creatorMsg = messages.find(
          (m) => m.sender_role === 'CREATOR' && m.sender_name && m.sender_name.trim().toLowerCase() !== 'creator'
        );
        const displayName =
          creatorMsg?.sender_name ||
          sub?.creator_name ||
          payout?.creator_name ||
          (lastMessage.sender_role === 'CREATOR' && lastMessage.sender_name !== 'Creator' ? lastMessage.sender_name : '') ||
          'Creator';
        const email =
          sub?.creator_email ||
          payout?.creator_email ||
          `${displayName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'creator'}@gmail.com`;

        resolvedCreator = {
          id: creatorId,
          email,
          display_name: displayName,
          role: 'CREATOR',
          country: 'Nigeria',
          preferred_category: 'PAGE_TURNING',
          is_adult_confirmed: true,
          created_at: lastMessage.created_at,
        };
      }

      activeConvs.push({ creator: resolvedCreator, lastMessage, unreadCount });
    }

    // Sort active conversations by latest message timestamp descending
    activeConvs.sort(
      (a, b) => new Date(b.lastMessage.created_at).getTime() - new Date(a.lastMessage.created_at).getTime()
    );

    // 2. Include all platform creators who haven't messaged yet so admin can initiate conversations
    const platformCreators = this.getPlatformCreators();
    const emptyConvs: { creator: Profile; lastMessage: ChatMessage; unreadCount: number }[] = [];

    for (const creator of platformCreators) {
      if (!seenCreatorIds.has(creator.id)) {
        seenCreatorIds.add(creator.id);
        emptyConvs.push({
          creator,
          lastMessage: {
            id: `empty-${creator.id}`,
            platform_id: PLATFORM_ID,
            creator_id: creator.id,
            sender_id: creator.id,
            sender_name: creator.display_name,
            sender_role: 'CREATOR',
            message: 'No messages yet — click to start chatting',
            created_at: creator.created_at || '1970-01-01T00:00:00.000Z',
            is_read: true,
          },
          unreadCount: 0,
        });
      }
    }

    // Sort empty conversations alphabetically by display name
    emptyConvs.sort((a, b) => (a.creator.display_name || '').localeCompare(b.creator.display_name || ''));

    return [...activeConvs, ...emptyConvs];
  }

  sendChatMessage(creatorId: string, sender: Profile, messageText: string): ChatMessage {
    this.reload();

    if (sender.role !== 'ADMIN') {
      const isSenderBanned =
        Boolean(sender.is_banned) ||
        isUserBlacklisted(sender.id) ||
        isEmailBlacklisted(sender.email) ||
        isUserBlacklisted(creatorId) ||
        Boolean(sender.payment_details?.is_banned) ||
        isBankAccountBlacklisted(sender.payment_details?.account_number) ||
        isBankAccountBlacklisted(sender.payment_details?.accountNumber) ||
        isBankAccountBlacklisted(sender.payment_details?.nigerian_account_number) ||
        isBankAccountBlacklisted(sender.payment_details?.nigerianAccountNumber);
      if (isSenderBanned) {
        throw new Error('Access denied: Your account is permanently banned from sending messages.');
      }
    }

    if (!this.data.chat_messages) this.data.chat_messages = [];
    const newMsg: ChatMessage = {
      id: ensureUuid(),
      platform_id: PLATFORM_ID,
      creator_id: creatorId,
      sender_id: sender.id,
      sender_name: sender.display_name,
      sender_role: sender.role,
      message: messageText.trim(),
      created_at: new Date().toISOString(),
      is_read: false,
    };

    this.data.chat_messages.push(newMsg);

    // If sender is ADMIN, notify the creator
    if (sender.role === 'ADMIN') {
      this.createNotification({
        user_id: creatorId,
        title: 'New Support Message from Admin',
        message: messageText.length > 80 ? messageText.substring(0, 77) + '...' : messageText,
        type: 'REVIEW',
        link: '/creator/messages',
      });
    } else {
      // If sender is CREATOR, notify admins
      this.createNotification({
        user_id: 'admin-001',
        title: `New Message from ${sender.display_name}`,
        message: messageText.length > 80 ? messageText.substring(0, 77) + '...' : messageText,
        type: 'REVIEW',
        link: `/admin/chat?creatorId=${creatorId}`,
      });
    }

    this.save();
    this.syncChatToSupabase(newMsg);
    return newMsg;
  }

  markChatRead(creatorId: string, readerRole: 'CREATOR' | 'ADMIN'): void {
    this.reload();
    if (!this.data.chat_messages) return;
    let changed = false;
    this.data.chat_messages.forEach((m) => {
      if ((m.creator_id === creatorId || m.sender_id === creatorId) && m.sender_role !== readerRole && !m.is_read) {
        m.is_read = true;
        changed = true;
      }
    });
    if (changed) {
      this.save();
      Promise.resolve(
        supabaseAdmin
          .from('chat_messages')
          .update({ is_read: true })
          .or(`creator_id.eq.${creatorId},sender_id.eq.${creatorId}`)
          .neq('sender_role', readerRole)
      ).catch((e: any) => console.warn('[Pages DB] Supabase markChatRead batch update warning:', e));
    }
  }

  getAdminUnreadChatCount(): number {
    this.reload();
    return (this.data.chat_messages || []).filter(
      (m) => !m.is_read && m.sender_role === 'CREATOR' && m.platform_id === PLATFORM_ID
    ).length;
  }

  getCreatorUnreadChatCount(creatorId: string): number {
    this.reload();
    return (this.data.chat_messages || []).filter(
      (m) => m.creator_id === creatorId && !m.is_read && m.sender_role === 'ADMIN' && m.platform_id === PLATFORM_ID
    ).length;
  }

  // ==========================================
  // REFERRAL LINK & MILESTONE SYSTEM ($35 BONUS)
  // ==========================================
  public async syncReferralsToSupabase(): Promise<void> {
    try {
      if (!this.data.referrals) return;
      await supabaseAdmin.from("platform_settings").upsert({
        key: "platform_referrals",
        value: this.data.referrals,
        updated_at: new Date().toISOString(),
      });
    } catch (err) {
      console.warn("[Pages DB] Failed to sync referrals to Supabase:", err);
    }
  }

  public deduplicateReferrals(): boolean {
    if (!this.data.referrals || this.data.referrals.length === 0) return false;
    const initialLen = this.data.referrals.length;
    const byUser = new Map<string, Referral>();

    for (const r of this.data.referrals) {
      if (!r.referred_user_id) continue;
      const existing = byUser.get(r.referred_user_id);
      if (!existing) {
        byUser.set(r.referred_user_id, { ...r });
      } else {
        const isRewarded =
          existing.reward_status === 'REWARDED' ||
          existing.milestone_reached ||
          r.reward_status === 'REWARDED' ||
          r.milestone_reached;
        existing.milestone_reached = Boolean(isRewarded);
        existing.reward_status = isRewarded ? 'REWARDED' : 'PENDING';
        existing.rewarded_at = existing.rewarded_at || r.rewarded_at;
        existing.audition_passed = Boolean(existing.audition_passed || r.audition_passed);
        existing.videos_completed_count = Math.max(
          existing.videos_completed_count || 0,
          r.videos_completed_count || 0
        );
      }
    }

    this.data.referrals = Array.from(byUser.values());
    const changed = this.data.referrals.length !== initialLen;
    if (changed) {
      this.save();
    }
    return changed;
  }

  public async syncReferralsFromSupabase(): Promise<void> {
    try {
      let changed = false;
      if (!this.data.referrals) this.data.referrals = [];

      this.deduplicateReferrals();

      // 1. Fetch saved referrals list from Supabase platform_settings
      const { data: refSetting, error: refErr } = await supabaseAdmin
        .from('platform_settings')
        .select('value')
        .eq('key', 'platform_referrals')
        .single();
      if (!refErr && refSetting && Array.isArray(refSetting.value)) {
        const existingByUser = new Map(this.data.referrals.map((r) => [r.referred_user_id, r]));
        for (const r of refSetting.value) {
          if (!r.referred_user_id) continue;
          if (!existingByUser.has(r.referred_user_id)) {
            this.data.referrals.push(r);
            existingByUser.set(r.referred_user_id, r);
            changed = true;
          } else {
            const existing = existingByUser.get(r.referred_user_id);
            if (existing) {
              if (r.milestone_reached && !existing.milestone_reached) {
                existing.milestone_reached = true;
                existing.reward_status = "REWARDED";
                existing.rewarded_at = r.rewarded_at || new Date().toISOString();
                changed = true;
              }
              if ((r.videos_completed_count || 0) > (existing.videos_completed_count || 0)) {
                existing.videos_completed_count = r.videos_completed_count;
                changed = true;
              }
              if (r.audition_passed && !existing.audition_passed) {
                existing.audition_passed = true;
                changed = true;
              }
            }
          }
        }
      }

      // 2. Auto-reconcile any profiles in Supabase with payment_details.referred_by_id
      const { data: referredProfiles, error: profErr } = await supabaseAdmin
        .from('profiles')
        .select('id, display_name, email, sample_status, payment_details, created_at')
        .not('payment_details->referred_by_id', 'is', null);

      if (!profErr && Array.isArray(referredProfiles)) {
        for (const rp of referredProfiles) {
          const referrerId = rp.payment_details?.referred_by_id || rp.payment_details?.referred_by;
          if (!referrerId) continue;

          // Check if this referral already exists
          const exists = this.data.referrals.some(
            (r) => r.referred_user_id === rp.id
          );
          if (!exists) {
            const referrer = this.getProfileById(referrerId);
            const stats = this.getCreatorStats(rp.id);
            const auditionPassed = rp.sample_status === 'APPROVED';
            const videosCount = stats.approvedFullCount || 0;
            const milestoneReached = Boolean(auditionPassed && videosCount >= 8);
            const newRef: Referral = {
              id: ensureUuid(),
              referrer_id: referrerId,
              referrer_name: rp.payment_details?.referrer_name || referrer?.display_name || 'Referrer',
              referred_user_id: rp.id,
              referred_user_name: rp.display_name,
              referred_user_email: rp.email,
              audition_passed: auditionPassed,
              videos_completed_count: videosCount,
              milestone_reached: milestoneReached,
              reward_amount_usd: 35.0,
              reward_status: milestoneReached ? 'REWARDED' : 'PENDING',
              rewarded_at: milestoneReached ? new Date().toISOString() : undefined,
              created_at: rp.created_at || new Date().toISOString(),
              updated_at: rp.created_at || new Date().toISOString(),
            };
            this.data.referrals.unshift(newRef);
            changed = true;
          }
        }
      }

      this.deduplicateReferrals();

      if (changed) {
        this.save();
        await this.syncReferralsToSupabase();
      }
    } catch (err) {
      console.warn("Failed to sync referrals from Supabase:", err);
    }
  }

  getReferralCodeForProfile(profileId: string): string {
    const profile = this.getProfileById(profileId);
    if (!profile) return '';

    if (profile.referral_code) {
      return profile.referral_code;
    }

    if (profile.payment_details?.referral_code) {
      profile.referral_code = profile.payment_details.referral_code;
      return profile.referral_code;
    }

    // Stable deterministic code so it never mutates across sessions/restarts
    const prefix = (profile.display_name || 'CREAT').replace(/[^a-zA-Z0-9]/g, '').substring(0, 5).toUpperCase() || 'CREAT';
    const cleanId = profile.id.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const suffix = cleanId.substring(0, 5) || '10001';
    const code = `${prefix}-${suffix}`;

    profile.referral_code = code;
    if (!profile.payment_details) profile.payment_details = {};
    profile.payment_details.referral_code = code;
    this.save();
    this.syncProfileToSupabase(profile);
    return code;
  }

  getProfileByReferralCode(code: string): Profile | undefined {
    this.reload();
    const cleanCode = (code || '').trim().toUpperCase();
    if (!cleanCode) return undefined;

    // 1. Direct code, details, or ID match
    const directMatch = this.data.profiles.find((p) => {
      if (p.referral_code && p.referral_code.toUpperCase() === cleanCode) return true;
      if (p.payment_details?.referral_code && String(p.payment_details.referral_code).toUpperCase() === cleanCode) return true;
      if (p.id === code || p.id.toUpperCase() === cleanCode) return true;
      return false;
    });
    if (directMatch) return directMatch;

    // 2. Computed stable code match
    const computedMatch = this.data.profiles.find((p) => {
      const prefix = (p.display_name || 'CREAT').replace(/[^a-zA-Z0-9]/g, '').substring(0, 5).toUpperCase() || 'CREAT';
      const cleanId = p.id.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      const suffix = cleanId.substring(0, 5) || '10001';
      return `${prefix}-${suffix}` === cleanCode;
    });
    if (computedMatch) return computedMatch;

    // 3. Name or email match
    const normalizedInput = cleanCode.replace(/[^a-zA-Z0-9]/g, '');
    if (normalizedInput.length >= 3) {
      const nameMatch = this.data.profiles.find((p) => {
        const normName = (p.display_name || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        const normEmail = (p.email || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        return (normName && normName === normalizedInput) || (normEmail && normEmail === normalizedInput);
      });
      if (nameMatch) return nameMatch;
    }

    return undefined;
  }

  createReferral(referrerId: string, referredUserId: string): Referral {
    this.reload();
    if (!this.data.referrals) {
      this.data.referrals = [];
    }

    const existing = this.data.referrals.find(
      (r) => r.referrer_id === referrerId && r.referred_user_id === referredUserId
    );
    if (existing) {
      return existing;
    }

    const referrer = this.getProfileById(referrerId);
    const referredUser = this.getProfileById(referredUserId);

    if (!referrer || !referredUser) {
      throw new Error('Referrer or Referred User not found.');
    }

    const now = new Date().toISOString();
    const approvedVideosCount = this.data.submissions.filter(
      (s) => s.creator_id === referredUserId && s.status === 'APPROVED' && !s.is_sample
    ).length;

    const newReferral: Referral = {
      id: ensureUuid(),
      referrer_id: referrerId,
      referred_user_id: referredUserId,
      referred_user_name: referredUser.display_name,
      referred_user_email: referredUser.email,
      audition_passed: referredUser.sample_status === 'APPROVED',
      videos_completed_count: approvedVideosCount,
      milestone_reached: false,
      reward_amount_usd: 35.0,
      reward_status: 'PENDING',
      created_at: now,
      updated_at: now,
    };

    this.data.referrals.push(newReferral);
    this.save();
    this.syncReferralsToSupabase();

    this.createNotification({
      user_id: referrerId,
      title: 'New Creator Joined via Your Link!',
      message: `${referredUser.display_name} registered using your referral link. You will earn $35.00 once they pass their audition and upload 8 approved videos!`,
      type: 'SYSTEM',
      link: '/creator/referrals',
    });

    this.checkAndUpdateReferralMilestone(referredUserId);

    return newReferral;
  }

  checkAndUpdateReferralMilestone(referredUserId: string, shouldPersist: boolean = true): any {
    if (!this.data.referrals) {
      this.data.referrals = [];
    }

    this.deduplicateReferrals();

    const referralIndex = this.data.referrals.findIndex((r) => r.referred_user_id === referredUserId);
    if (referralIndex === -1) return;

    const referral = this.data.referrals[referralIndex];
    if (referral.reward_status === 'REWARDED' || referral.milestone_reached) {
      referral.reward_status = 'REWARDED';
      referral.milestone_reached = true;
      return referral;
    }

    // Check if an earnings ledger entry already exists for this referral milestone
    const existingRewardLedger = (this.data.earnings_ledger || []).find(
      (l) => l.creator_id === referral.referrer_id && l.description && l.description.includes(referredUserId)
    );
    if (existingRewardLedger) {
      referral.reward_status = 'REWARDED';
      referral.milestone_reached = true;
      referral.rewarded_at = referral.rewarded_at || existingRewardLedger.created_at;
      if (shouldPersist) this.save();
      return referral;
    }

    const referredUser = this.getProfileById(referredUserId);
    if (!referredUser) return;

    const auditionPassed = referredUser.sample_status === 'APPROVED';
    const videosCompletedCount = this.data.submissions.filter(
      (s) => s.creator_id === referredUserId && s.status === 'APPROVED' && !s.is_sample
    ).length;

    referral.audition_passed = auditionPassed;
    referral.videos_completed_count = videosCompletedCount;

    if (auditionPassed && videosCompletedCount >= 8) {
      referral.milestone_reached = true;
      referral.reward_status = 'REWARDED';
      referral.rewarded_at = new Date().toISOString();

      const existingLedger = (this.data.earnings_ledger || []).find(
        (l) => l.creator_id === referral.referrer_id && l.description && l.description.includes(referredUserId)
      );

      if (!existingLedger) {
        const creditEntry: EarningsLedgerEntry = {
          id: ensureUuid(),
          platform_id: PLATFORM_ID,
          creator_id: referral.referrer_id,
          type: 'CREDIT',
          amount_usd: 35.0,
          description: `Referral Bonus ($35): ${referral.referred_user_name} (${referredUserId}) passed audition & 8 videos milestone`,
          created_at: new Date().toISOString(),
        };
        this.data.earnings_ledger.push(creditEntry);
        if (shouldPersist) {
          this.save();
          this.syncLedgerToSupabase(creditEntry);
        }

        // Check if unlock notification was already sent to avoid duplicate emails
        const alreadyNotified = (this.data.notifications || []).some(
          (n) => n.user_id === referral.referrer_id &&
                 n.title && n.title.includes('Referral Bonus Unlocked') &&
                 n.message && n.message.includes(referral.referred_user_name)
        );

        if (!alreadyNotified) {
          this.createNotification({
            user_id: referral.referrer_id,
            title: 'Referral Bonus Unlocked! (+$35.00)',
            message: `Congratulations! ${referral.referred_user_name} completed their audition and 8 videos milestone. $35.00 has been credited to your earnings!`,
            type: 'PAYOUT',
            link: '/creator/referrals',
          });

          try {
            const referrer = this.data.profiles.find((p) => p.id === referral.referrer_id);
            sendNotificationEmail({
              to: ADMIN_NOTIFICATION_EMAILS,
              recipientName: 'Admin',
              type: 'GENERAL',
              title: `$35 Referral Payout Triggered for ${referrer?.display_name || 'Referrer'}`,
              message: `Creator ${referrer?.display_name || 'Referrer'} (${referral.referrer_id}) earned a $35 referral bonus because ${referral.referred_user_name} passed audition and reached 8 approved production videos.`,
              link: '/admin/referrals',
            });
          } catch (err) {
            console.warn('Referral alert email warning:', err);
          }
        }
      }
      if (shouldPersist) {
        this.save();
        this.syncReferralsToSupabase();
      }
    }

    if (shouldPersist) this.save();
    return referral;
  }

  getReferralsByReferrer(referrerId: string): Referral[] {
    this.reload();
    if (!this.data.referrals) this.data.referrals = [];

    this.deduplicateReferrals();

    const referrer = this.getProfileById(referrerId);
    const referrerCode = referrer?.referral_code || referrer?.payment_details?.referral_code;

    // Auto-reconcile any profiles linked via referred_by_id OR payment_details.referred_by_id OR matching code
    const referredProfiles = this.data.profiles.filter(
      (p) =>
        p.referred_by_id === referrerId ||
        p.payment_details?.referred_by_id === referrerId ||
        p.payment_details?.referred_by === referrerId ||
        (referrerCode && p.payment_details?.ref_code_used?.toUpperCase() === referrerCode.toUpperCase())
    );
    let addedAny = false;
    for (const rp of referredProfiles) {
      const exists = this.data.referrals.some((r) => r.referred_user_id === rp.id);
      if (!exists) {
        const referrer = this.getProfileById(referrerId);
        const approvedCount = this.data.submissions.filter((s) => s.creator_id === rp.id && s.status === 'APPROVED' && !s.is_sample).length;
        const auditionPassed = rp.sample_status === 'APPROVED';
        const milestoneReached = Boolean(auditionPassed && approvedCount >= 8);
        const newRef: Referral = {
          id: ensureUuid(),
          referrer_id: referrerId,
          referred_user_id: rp.id,
          referred_user_name: rp.display_name,
          referred_user_email: rp.email,
          audition_passed: auditionPassed,
          videos_completed_count: approvedCount,
          milestone_reached: milestoneReached,
          reward_amount_usd: 35.0,
          reward_status: milestoneReached ? 'REWARDED' : 'PENDING',
          created_at: rp.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        this.data.referrals.unshift(newRef);
        addedAny = true;
      }
    }
    if (addedAny) {
      this.deduplicateReferrals();
      this.save();
      this.syncReferralsToSupabase();
    }

    const checkedUsers = new Set<string>();
    for (const referral of this.data.referrals) {
      if (referral.referrer_id === referrerId && !checkedUsers.has(referral.referred_user_id)) {
        checkedUsers.add(referral.referred_user_id);
        if (referral.reward_status !== 'REWARDED') {
          this.checkAndUpdateReferralMilestone(referral.referred_user_id);
        }
      }
    }
    return this.data.referrals.filter((r) => r.referrer_id === referrerId);
  }

  getPlatformReferrals(): Referral[] {
    this.reload();
    if (!this.data.referrals) this.data.referrals = [];

    this.deduplicateReferrals();

    const referredProfiles = this.data.profiles.filter((p) => Boolean(p.referred_by_id));
    let addedAny = false;
    for (const rp of referredProfiles) {
      const exists = this.data.referrals.some((r) => r.referred_user_id === rp.id);
      if (!exists && rp.referred_by_id) {
        const approvedCount = this.data.submissions.filter((s) => s.creator_id === rp.id && s.status === 'APPROVED' && !s.is_sample).length;
        const auditionPassed = rp.sample_status === 'APPROVED';
        const milestoneReached = Boolean(auditionPassed && approvedCount >= 8);
        const newRef: Referral = {
          id: ensureUuid(),
          referrer_id: rp.referred_by_id,
          referred_user_id: rp.id,
          referred_user_name: rp.display_name,
          referred_user_email: rp.email,
          audition_passed: auditionPassed,
          videos_completed_count: approvedCount,
          milestone_reached: milestoneReached,
          reward_amount_usd: 35.0,
          reward_status: milestoneReached ? 'REWARDED' : 'PENDING',
          created_at: rp.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        this.data.referrals.unshift(newRef);
        addedAny = true;
      }
    }
    if (addedAny) {
      this.deduplicateReferrals();
      this.save();
      this.syncReferralsToSupabase();
    }

    const checkedUsers = new Set<string>();
    for (const referral of this.data.referrals) {
      if (!checkedUsers.has(referral.referred_user_id)) {
        checkedUsers.add(referral.referred_user_id);
        if (referral.reward_status !== 'REWARDED') {
          this.checkAndUpdateReferralMilestone(referral.referred_user_id);
        }
      }
    }
    return this.data.referrals;
  }

  getLedgerEntries(): EarningsLedgerEntry[] {
    this.reload();
    return this.data.earnings_ledger || [];
  }

  // ==========================================
  // BLACKLIST & BAN MANAGEMENT
  // ==========================================
  getBannedIps(): string[] {
    this.reload();
    return Array.from(new Set(this.data.banned_ips || []));
  }

  isIpBanned(ip: string): boolean {
    if (!ip) return false;
    const cleanIp = ip.trim();
    if (!cleanIp) return false;
    const bannedList = this.getBannedIps();
    return bannedList.some((b) => b === cleanIp);
  }

  banIp(ip: string, reason?: string, targetUserId?: string): void {
    if (!ip) return;
    const cleanIp = ip.trim();
    if (!cleanIp) return;
    this.reload();
    if (!this.data.banned_ips) this.data.banned_ips = [];
    if (!this.data.banned_ips.includes(cleanIp)) {
      this.data.banned_ips.push(cleanIp);
    }
    if (!this.data.banned_entries) this.data.banned_entries = [];
    const existingIdx = this.data.banned_entries.findIndex((e) => e.type === 'IP' && e.value === cleanIp);
    if (existingIdx === -1) {
      const entry: BannedEntry = {
        id: ensureUuid(),
        type: 'IP',
        value: cleanIp,
        reason: reason || 'Permanent ban enforcement',
        target_user_ids: targetUserId ? [targetUserId] : undefined,
        created_at: new Date().toISOString(),
      };
      this.data.banned_entries.unshift(entry);
    }
    this.save();
  }

  unbanIp(ip: string): void {
    if (!ip) return;
    const cleanIp = ip.trim();
    this.reload();
    if (this.data.banned_ips) {
      this.data.banned_ips = this.data.banned_ips.filter((b) => b !== cleanIp);
    }
    if (this.data.banned_entries) {
      this.data.banned_entries = this.data.banned_entries.filter(
        (e) => !(e.type === 'IP' && e.value === cleanIp)
      );
    }
    this.save();
  }

  getBannedDevices(): string[] {
    this.reload();
    return Array.from(new Set(this.data.banned_devices || []));
  }

  isDeviceBanned(deviceId: string): boolean {
    if (!deviceId) return false;
    const cleanDevice = deviceId.trim();
    if (!cleanDevice) return false;
    const bannedList = this.getBannedDevices();
    return bannedList.some((b) => b === cleanDevice);
  }

  banDevice(deviceId: string, reason?: string, targetUserId?: string): void {
    if (!deviceId) return;
    const clean = deviceId.trim();
    if (!clean) return;
    this.reload();
    if (!this.data.banned_devices) this.data.banned_devices = [];
    if (!this.data.banned_devices.includes(clean)) {
      this.data.banned_devices.push(clean);
    }
    if (!this.data.banned_entries) this.data.banned_entries = [];
    const existingIdx = this.data.banned_entries.findIndex((e) => e.type === 'DEVICE' && e.value === clean);
    if (existingIdx === -1) {
      const entry: BannedEntry = {
        id: ensureUuid(),
        type: 'DEVICE',
        value: clean,
        reason: reason || 'Permanent device ban',
        target_user_ids: targetUserId ? [targetUserId] : undefined,
        created_at: new Date().toISOString(),
      };
      this.data.banned_entries.unshift(entry);
    }
    this.save();
  }

  unbanDevice(deviceId: string): void {
    if (!deviceId) return;
    const clean = deviceId.trim();
    this.reload();
    if (this.data.banned_devices) {
      this.data.banned_devices = this.data.banned_devices.filter((b) => b !== clean);
    }
    if (this.data.banned_entries) {
      this.data.banned_entries = this.data.banned_entries.filter(
        (e) => !(e.type === 'DEVICE' && e.value === clean)
      );
    }
    this.save();
  }

  getBannedEntries(): BannedEntry[] {
    this.reload();
    return this.data.banned_entries || [];
  }

  removeBannedEntry(id: string): boolean {
    this.reload();
    if (!this.data.banned_entries) return false;
    const idx = this.data.banned_entries.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    const entry = this.data.banned_entries[idx];
    if (entry.type === 'IP' && this.data.banned_ips) {
      this.data.banned_ips = this.data.banned_ips.filter((ip) => ip !== entry.value);
    }
    if (entry.type === 'DEVICE' && this.data.banned_devices) {
      this.data.banned_devices = this.data.banned_devices.filter((dev) => dev !== entry.value);
    }
    this.data.banned_entries.splice(idx, 1);
    this.save();
    return true;
  }

  unbanCreatorEntries(creatorId: string): void {
    if (!creatorId) return;
    this.reload();
    if (!this.data.banned_entries) return;
    const entriesToRemove = this.data.banned_entries.filter(
      (e) => e.target_user_ids && e.target_user_ids.includes(creatorId)
    );
    for (const entry of entriesToRemove) {
      if (entry.type === 'IP' && this.data.banned_ips) {
        this.data.banned_ips = this.data.banned_ips.filter((ip) => ip !== entry.value);
      }
      if (entry.type === 'DEVICE' && this.data.banned_devices) {
        this.data.banned_devices = this.data.banned_devices.filter((dev) => dev !== entry.value);
      }
    }
    this.data.banned_entries = this.data.banned_entries.filter(
      (e) => !e.target_user_ids || !e.target_user_ids.includes(creatorId)
    );
    this.save();
  }

  // ==========================================
  // TESTIMONIALS & REVIEWS
  // ==========================================
  getTestimonials(filters?: { creatorId?: string; status?: string; minRating?: number }): Testimonial[] {
    this.reload();
    return (this.data.testimonials || [])
      .filter((t) => {
        if (filters?.creatorId && t.creator_id !== filters.creatorId) return false;
        if (filters?.status && t.status !== filters.status) return false;
        if (filters?.minRating && t.rating < filters.minRating) return false;
        return true;
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  getTestimonialById(id: string): Testimonial | undefined {
    this.reload();
    return (this.data.testimonials || []).find((t) => t.id === id);
  }

  getTestimonialByPayoutId(payoutId: string): Testimonial | undefined {
    this.reload();
    return (this.data.testimonials || []).find((t) => t.payout_id === payoutId);
  }

  getPendingPayoutReviews(creatorId: string): PayoutRequest[] {
    this.reload();
    const reviewedPayoutIds = new Set(
      (this.data.testimonials || [])
        .filter((t) => t.creator_id === creatorId)
        .map((t) => t.payout_id)
    );

    return (this.data.payout_requests || [])
      .filter(
        (p) =>
          p.creator_id === creatorId &&
          p.status === 'PAID' &&
          !p.review_prompted &&
          !reviewedPayoutIds.has(p.id)
      )
      .sort((a, b) => new Date(b.processed_at || b.requested_at).getTime() - new Date(a.processed_at || a.requested_at).getTime());
  }

  markPayoutReviewPrompted(payoutId: string, creatorId: string): boolean {
    this.reload();
    const payout = (this.data.payout_requests || []).find(
      (p) => p.id === payoutId && p.creator_id === creatorId
    );
    if (!payout) return false;
    if (payout.review_prompted) return true;

    payout.review_prompted = true;
    payout.review_prompted_at = new Date().toISOString();
    this.save();
    this.syncPayoutToSupabase(payout).catch(() => {});
    return true;
  }

  createTestimonial(data: Omit<Testimonial, 'id' | 'created_at'>): Testimonial {
    this.reload();
    if (!this.data.testimonials) this.data.testimonials = [];

    const payout = this.data.payout_requests.find((p) => p.id === data.payout_id);
    if (!payout) {
      throw new Error('Payout request not found.');
    }
    if (payout.status !== 'PAID') {
      throw new Error('Testimonials can only be submitted for completed/paid payouts.');
    }
    if (payout.creator_id !== data.creator_id) {
      throw new Error('You can only review your own payouts.');
    }

    const existing = this.data.testimonials.find((t) => t.payout_id === data.payout_id);
    if (existing) {
      throw new Error('A testimonial has already been submitted for this payout.');
    }

    const item: Testimonial = {
      ...data,
      id: ensureUuid(),
      status: data.status || 'PENDING',
      created_at: new Date().toISOString(),
    };

    payout.review_prompted = true;
    payout.review_prompted_at = new Date().toISOString();
    this.data.testimonials.unshift(item);
    this.save();
    this.syncTestimonialToSupabase(item).catch(() => {});
    return item;
  }

  updateTestimonial(
    id: string,
    updates: { review?: string; rating?: number },
    adminUser?: Profile
  ): Testimonial {
    this.reload();
    const item = (this.data.testimonials || []).find((t) => t.id === id);
    if (!item) throw new Error('Testimonial not found.');
    if (updates.review !== undefined) {
      const trimmed = updates.review.trim();
      if (!trimmed) throw new Error('Review text cannot be empty.');
      item.review = trimmed;
    }
    if (updates.rating !== undefined) {
      const parsed = Math.max(1, Math.min(5, Math.round(Number(updates.rating))));
      if (!Number.isNaN(parsed)) {
        item.rating = parsed;
      }
    }
    this.save();
    this.syncTestimonialToSupabase(item).catch(() => {});
    return item;
  }

  approveTestimonial(id: string, adminUser?: Profile): Testimonial {
    this.reload();
    const item = (this.data.testimonials || []).find((t) => t.id === id);
    if (!item) throw new Error('Testimonial not found.');
    item.status = 'APPROVED';
    this.save();
    this.syncTestimonialToSupabase(item).catch(() => {});
    return item;
  }

  rejectTestimonial(id: string, adminUser?: Profile): Testimonial {
    this.reload();
    const item = (this.data.testimonials || []).find((t) => t.id === id);
    if (!item) throw new Error('Testimonial not found.');
    item.status = 'REJECTED';
    this.save();
    this.syncTestimonialToSupabase(item).catch(() => {});
    return item;
  }

  async syncTestimonialToSupabase(item: Testimonial): Promise<void> {
    try {
      const { data } = await supabaseAdmin
        .from('platform_settings')
        .select('value')
        .eq('key', 'platform_testimonials')
        .maybeSingle();

      let list: Testimonial[] = Array.isArray(data?.value) ? data.value : [];
      const idx = list.findIndex((t) => t.id === item.id || t.payout_id === item.payout_id);
      if (idx !== -1) {
        list[idx] = item;
      } else {
        list.unshift(item);
      }

      await supabaseAdmin.from('platform_settings').upsert({
        key: 'platform_testimonials',
        value: list,
        updated_at: new Date().toISOString(),
      });
    } catch (err) {
      console.warn('Failed to backup testimonial to platform_settings in pinkroom-pages:', err);
    }
  }

  public async deleteTestimonial(idOrPayoutId: string): Promise<boolean> {
    if (!this.data.testimonials) return false;
    const initialLen = this.data.testimonials.length;
    this.data.testimonials = this.data.testimonials.filter(
      (t) => t.id !== idOrPayoutId && t.payout_id !== idOrPayoutId
    );
    const changed = this.data.testimonials.length !== initialLen;
    if (changed) {
      this.save();
      try {
        await supabaseAdmin.from('platform_settings').upsert({
          key: 'platform_testimonials',
          value: this.data.testimonials,
          updated_at: new Date().toISOString(),
        });
      } catch (err) {
        console.warn('Failed to sync deleted testimonial to platform_settings in pinkroom-pages:', err);
      }
    }
    return changed;
  }

  public async syncTestimonialsFromSupabase(): Promise<Testimonial[]> {
    try {
      const { data, error } = await supabaseAdmin
        .from('platform_settings')
        .select('value')
        .eq('key', 'platform_testimonials')
        .maybeSingle();

      if (!error && Array.isArray(data?.value)) {
        const supaList: Testimonial[] = data.value;
        const currentList: Testimonial[] = this.data.testimonials || [];
        const supaMap = new Map(supaList.map((t) => [t.id, t]));
        
        // Preserve any recent local testimonials (within last 10 mins) not yet in Supabase
        const localUnsynced = currentList.filter(
          (local) => !supaMap.has(local.id) && Date.now() - new Date(local.created_at).getTime() < 1000 * 60 * 10
        );

        const merged: Testimonial[] = [...supaList, ...localUnsynced];
        const prev = JSON.stringify(this.data.testimonials || []);
        this.data.testimonials = merged;
        if (JSON.stringify(this.data.testimonials) !== prev) {
          this.save();
        }

        // If local items were missing from Supabase, push the merged list back to Supabase
        if (localUnsynced.length > 0) {
          try {
            await supabaseAdmin.from('platform_settings').upsert({
              key: 'platform_testimonials',
              value: merged,
              updated_at: new Date().toISOString(),
            });
          } catch {}
        }
      }
    } catch (err) {
      console.warn('Failed to sync testimonials in pinkroom-pages:', err);
    }
    return this.data.testimonials || [];
  }
}

export const db = new PagesDatabaseService();
