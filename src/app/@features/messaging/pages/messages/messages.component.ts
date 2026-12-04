import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { DatePipe } from '@angular/common';

import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SkeletonComponent } from '../../../../@shared/components/skeleton/skeleton.component';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ViewportService } from '../../../../@core/utility/viewport.service';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { RoleEnum } from '../../../auth/model/auth.model';
import { AnnouncementComposerComponent } from '../../components/announcement-composer/announcement-composer.component';
import { ChatThreadComponent } from '../../components/chat-thread/chat-thread.component';
import { MessageTicksComponent } from '../../components/message-ticks/message-ticks.component';
import { NewConversationComponent } from '../../components/new-conversation/new-conversation.component';
import {
  IConversationSummary,
  IDirectoryPerson,
  IMessage,
  IStreamEvent,
} from '../../models/messaging.model';
import { MessagingService } from '../../services/messaging.service';
import {
  appendMessage,
  lastMessageFrom,
  mergeInbox,
  mergeThread,
  messageFrom,
  settleLastMessage,
  settleMessage,
  withLastMessage,
} from '../../utils/inbox-sync';
import { listTimestamp } from '../../utils/message-day';
import { readablePreview } from '../../utils/readable-text';
import { sendFailureText } from '../../utils/send-failure';

/**
 * Messages — the familiar two-pane chat layout: threads on the left, the open
 * conversation on the right.
 *
 * The arrangement is borrowed deliberately. Everyone who will use this has
 * used WhatsApp, so the layout, the bubble alignment and the unread pill need
 * no explanation. The one thing not borrowed is the colour: outgoing bubbles
 * are Acheva blue rather than WhatsApp green, because green is off-palette
 * here and a chat that looked like a different product inside the app would be
 * more disorienting than a chat with unfamiliar colours.
 */
@Component({
  selector: 'app-messages',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    DatePipe,
    ButtonComponent,
    SkeletonComponent,
    MessageTicksComponent,
    ChatThreadComponent,
  ],
  templateUrl: './messages.component.html',
  styleUrl: './messages.component.scss',
})
export class MessagesComponent implements OnInit {
  private readonly messaging = inject(MessagingService);
  private readonly auth = inject(AuthenticationService);
  private readonly toast = inject(ToastService);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly viewport = inject(ViewportService);
  readonly isMobile = this.viewport.isMobile;

  readonly conversations = signal<IConversationSummary[]>([]);
  readonly messages = signal<IMessage[]>([]);
  readonly active = signal<IConversationSummary | null>(null);
  readonly loadingInbox = signal(true);
  readonly loadingThread = signal(false);
  readonly search = signal('');

  /** Only these offices can address a room. Mirrors the server's rule. */
  readonly canAnnounce = computed(() => {
    const role = this.auth.activeAccount()?.role;
    return (
      role === RoleEnum.HOD ||
      role === RoleEnum.DEAN ||
      role === RoleEnum.COURSE_ADVISOR
    );
  });

  /**
   * Support lives on its own page, not in this list.
   *
   * "Messages" means people at your institution — colleagues, your Course
   * Advisor, notices from your Head. Acheva's support desk is a different
   * relationship with a different address, and mixing a helpdesk ticket in
   * among departmental threads makes both harder to find.
   */
  readonly visible = computed(() =>
    this.conversations().filter((c) => c.kind !== 'SUPPORT')
  );

  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    if (!term) return this.visible();
    return this.visible().filter((c) =>
      (c.title ?? '').toLowerCase().includes(term)
    );
  });

  readonly totalUnread = computed(() =>
    this.visible().reduce((sum, c) => sum + c.unread, 0)
  );

  ngOnInit(): void {
    this.loadInbox();

    // The stream belongs to the service and runs for the whole session, so
    // this page only listens. Connecting here was what made the chat live only
    // while it was on screen — and left the sidebar badge with nothing to
    // count from anywhere else in the app.
    this.messaging.start();
    this.messaging.stream$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.onStreamEvent(event));

    // The stream was down, or the tab was away: refetch both panes.
    this.messaging.resync$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.resync());

    // Leaving the page means no thread is being watched any more.
    this.destroyRef.onDestroy(() => this.messaging.setActiveConversation(null));
  }

  constructor() {
    // Phone: an open conversation takes the whole screen, composer at the
    // foot, so the bars step aside — and come back when it closes.
    effect(() =>
      this.viewport.hideChrome.set(this.isMobile() && !!this.active())
    );
    this.destroyRef.onDestroy(() => this.viewport.hideChrome.set(false));
  }

  /** Phone: back from a conversation to the list. */
  closeThread(): void {
    this.active.set(null);
    this.messaging.setActiveConversation(null);
  }

  /**
   * Only the newest inbox request may write the list. Two can be in flight
   * (a new conversation and a resync, say), and the older answering last
   * would put back what the newer had already replaced.
   */
  private inboxRequest = 0;

  /** `then` runs with the fresh rows — `openWith` uses it to open the new thread. */
  private loadInbox(then?: (rows: IConversationSummary[]) => void): void {
    const request = ++this.inboxRequest;
    this.messaging
      .inbox()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          if (request !== this.inboxRequest) return;
          this.conversations.set(
            mergeInbox(
              this.conversations(),
              resp.data.conversations,
              this.active()?.id ?? null
            )
          );
          this.loadingInbox.set(false);
          then?.(this.conversations());
        },
        error: () => this.loadingInbox.set(false),
      });
  }

  open(conversation: IConversationSummary): void {
    this.active.set(conversation);
    // Tell the service what is on screen, so a message arriving in THIS thread
    // is not also counted on the sidebar badge.
    this.messaging.setActiveConversation(conversation.id);
    this.loadingThread.set(true);
    this.messages.set([]);
    this.loadThread(conversation.id);
    // The pill goes now; the server is told once, when the thread has loaded.
    this.zeroUnread(conversation.id);
  }

  /**
   * Fetch the open thread. The first load fills it; a resync lays the fresh
   * page over what is on screen without a skeleton, keeping what is still
   * sending. A reply for a thread no longer open — they clicked on, or went
   * back — is dropped, or it would fill the new thread with the old one's
   * messages.
   */
  private loadThread(conversationId: string): void {
    this.messaging
      .thread(conversationId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          if (this.active()?.id !== conversationId) return;
          // The API returns newest first for cursor paging; the reader wants
          // oldest at the top, as every chat does.
          const fresh = [...resp.data.messages].reverse();
          this.messages.update((rows) => mergeThread(rows, fresh));
          this.loadingThread.set(false);
          // Something arrived while the stream was down, and they are looking
          // at it: it is read.
          if (resp.data.conversation.unread > 0) {
            this.clearUnread(conversationId);
          }
        },
        error: () => {
          if (this.active()?.id === conversationId) {
            this.loadingThread.set(false);
          }
        },
      });
  }

  /** Refetch both panes — see `MessagingService.resync$`. */
  private resync(): void {
    this.loadInbox();
    const open = this.active();
    if (open) this.loadThread(open.id);
  }

  private zeroUnread(conversationId: string): void {
    this.conversations.update((rows) =>
      rows.map((row) =>
        row.id === conversationId && row.unread > 0
          ? { ...row, unread: 0 }
          : row
      )
    );
  }

  private clearUnread(conversationId: string): void {
    this.zeroUnread(conversationId);
    this.messaging
      .markRead(conversationId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ error: () => undefined });
  }

  /**
   * Send optimistically.
   *
   * The bubble appears the instant Enter is pressed, marked pending, and is
   * replaced by the server's copy when it lands. On a network that stalls for
   * two seconds this is the whole difference between a chat that feels alive
   * and one that feels broken.
   */
  sendDraft(text: string): void {
    const body = text.trim();
    const conversation = this.active();
    if (!body || !conversation) return;

    const localId = `pending-${Date.now()}`;
    const at = new Date().toISOString();
    this.messages.update((rows) => [
      ...rows,
      {
        id: localId,
        body,
        kind: 'TEXT',
        sender: null,
        mine: true,
        createdAt: at,
        pending: true,
        read: false,
      },
    ]);
    // The row moves with the bubble, not a round trip later.
    this.conversations.update((rows) =>
      withLastMessage(
        rows,
        conversation.id,
        {
          preview: body,
          at,
          sender: null,
          mine: true,
          read: false,
          pending: true,
          localId,
        },
        'keep'
      )
    );
    this.messaging
      .send(conversation.id, body)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          this.messages.update((rows) =>
            settleMessage(rows, localId, resp.data)
          );
          this.conversations.update((rows) =>
            settleLastMessage(rows, conversation.id, localId, resp.data)
          );
        },
        error: (err: unknown) => {
          // Kept, marked failed. Dropping it would lose what someone typed.
          this.messages.update((rows) =>
            rows.map((row) =>
              row.id === localId
                ? { ...row, pending: false, failed: true }
                : row
            )
          );
          this.conversations.update((rows) =>
            settleLastMessage(rows, conversation.id, localId, null)
          );
          this.toast.showNotification(
            'error',
            'Not sent',
            sendFailureText(err)
          );
        },
      });
  }

  private onStreamEvent(event: IStreamEvent): void {
    if (event.type === 'conversation:new') {
      this.loadInbox();
      return;
    }

    if (event.type === 'message:read') {
      this.applyReadReceipt(event);
      return;
    }

    if (event.type !== 'message:new') return;

    const { conversationId } = event.payload;

    // A conversation this session has never seen: refetch rather than invent
    // a row, so it arrives with its real title.
    const known = this.conversations().some((c) => c.id === conversationId);
    if (!known) {
      this.loadInbox();
      return;
    }

    // The open thread gets the bubble AND its row moves with it — the row
    // used to be left behind, still saying "No messages yet" beside the
    // message. Any other thread moves up with one more unread.
    const isOpen = this.active()?.id === conversationId;
    this.conversations.update((rows) =>
      withLastMessage(
        rows,
        conversationId,
        lastMessageFrom(event),
        isOpen ? 'clear' : 'add'
      )
    );

    if (isOpen) {
      this.messages.update((rows) => appendMessage(rows, messageFrom(event)));
      this.clearUnread(conversationId);
    }
  }

  /**
   * The other side opened the thread: turn one tick into two.
   *
   * The event carries WHEN they read, not WHICH messages, so everything of
   * mine sent at or before that moment is marked read in one pass. That is the
   * same rule the server uses to answer the question on a fresh page load, so
   * a live receipt and a reload agree.
   */
  private applyReadReceipt(event: IStreamEvent): void {
    const { conversationId } = event.payload;
    const readAt = new Date(event.payload.at ?? Date.now()).getTime();

    if (this.active()?.id === conversationId) {
      this.messages.update((rows) =>
        rows.map((row) =>
          row.mine && !row.read && new Date(row.createdAt).getTime() <= readAt
            ? { ...row, read: true }
            : row
        )
      );
    }

    this.conversations.update((rows) =>
      rows.map((row) => {
        if (row.id !== conversationId || !row.lastMessage?.mine) return row;
        const at = row.lastMessage.at;
        if (at && new Date(at).getTime() > readAt) return row;
        return { ...row, lastMessage: { ...row.lastMessage, read: true } };
      })
    );
  }

  /**
   * Which tick a message of mine shows: none while it is in flight or failed,
   * one once the server has it, two once it has been read.
   */
  tickFor(message: IMessage): 'none' | 'sent' | 'read' {
    if (!message.mine || message.pending || message.failed) return 'none';
    return message.read ? 'read' : 'sent';
  }

  /** The same question for an inbox row's newest message. */
  rowTickFor(conversation: IConversationSummary): 'none' | 'sent' | 'read' {
    const last = conversation.lastMessage;
    if (!last?.mine || conversation.kind === 'ANNOUNCEMENT') return 'none';
    if (last.pending || last.failed) return 'none';
    return last.read ? 'read' : 'sent';
  }

  /**
   * Start a conversation.
   *
   * The picker returns a person; opening the thread is find-or-create, so
   * choosing somebody already spoken to lands in the existing conversation
   * rather than starting a second one beside it.
   */
  startConversation(): void {
    this.dialog
      .open(NewConversationComponent, {
        width: 'min(520px, 94vw)',
        panelClass: 'messaging-picker-panel',
        autoFocus: false,
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (person: IDirectoryPerson | null | undefined) => {
          if (person) this.openWith(person);
        },
      });
  }

  private openWith(person: IDirectoryPerson): void {
    this.messaging
      .openWith(person.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          const id = String(resp.data?._id ?? '');
          if (!id) return;

          // Reload so the new thread is in the list with a real title, then
          // open it. Synthesising a row here would mean two places that know
          // how an inbox row is shaped.
          this.loadInbox((rows) => {
            const found = rows.find((c) => c.id === id);
            if (found) this.open(found);
          });
        },
        error: (err) => {
          this.toast.showNotification(
            'error',
            'Could not start that conversation',
            err?.error?.message ?? 'Please try again.'
          );
        },
      });
  }

  compose(): void {
    this.dialog
      .open(AnnouncementComposerComponent, { width: 'min(640px, 92vw)' })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sent) => {
          if (sent) this.loadInbox();
        },
      });
  }

  initialsFor(conversation: IConversationSummary): string {
    if (conversation.kind === 'ANNOUNCEMENT') return '📣';
    return (conversation.title ?? '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
  }

  /** A preview safe to print — never raw ciphertext. See `readable-text.ts`. */
  previewOf(conversation: IConversationSummary): string {
    return readablePreview(conversation.lastMessage?.preview);
  }

  /** Time for today's threads, a day for anything older. WhatsApp's rule. */
  stampFor(conversation: IConversationSummary): string {
    return listTimestamp(conversation.lastMessage?.at);
  }

  trackById = (_: number, item: { id: string }) => item.id;
}
