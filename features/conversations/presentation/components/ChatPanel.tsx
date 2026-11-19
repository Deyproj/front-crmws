'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Conversation, Message } from '@/features/conversations';
import { MODE_LABELS, STATUS_LABELS } from '@/features/conversations';
import { useAgentConfig } from '@/features/agent/presentation/hooks/useAgentConfig';
import { useTeamMembers } from '@/features/organization/presentation/hooks/useTeamMembers';
import type { Membership } from '@/features/organization';
import type { Contact } from '@/features/contacts';
import { useQuickReplies } from '@/features/quickReplies/presentation/hooks/useQuickReplies';
import { QuickReplyPicker } from '@/features/quickReplies/presentation/components/QuickReplyPicker';
import type { QuickReply } from '@/features/quickReplies';
import { TemplateSendPanel } from './TemplateSendPanel';
import { initials } from '@/lib/utils/initials';
import { formatWhatsAppText } from '@/lib/utils/formatWhatsAppText';
import { formatChatTimestamp } from '@/lib/utils/formatRelativeTime';
import {
  SendIcon,
  BotIcon,
  UserIcon,
  UsersIcon,
  ChevronLeftIcon,
  InfoIcon,
  MessageSquareIcon,
  ZoomInIcon,
  XIcon,
  PaperclipIcon,
  FileIcon,
  CheckIcon,
  CheckCheckIcon,
  AlertTriangleIcon,
} from '@/components/ui/icons';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';

/** Debe coincidir con spring.servlet.multipart.max-file-size en api-crmws — feedback inmediato en vez de esperar un 413. */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export function ChatPanel({
  conversation,
  messages,
  hasOlderMessages = false,
  loadingOlder = false,
  onLoadOlder,
  contact,
  myMembershipId,
  myRole,
  actionPending,
  actionError,
  onTakeOver,
  onRelease,
  onTransfer,
  onSend,
  onSendMedia,
  outsideServiceWindow,
  onSendTemplate,
  onDismissTemplateRequirement,
  className = 'flex',
  onBack,
  onOpenContact,
}: {
  conversation: Conversation | null;
  messages: Message[];
  /** Hay mensajes anteriores a los cargados — muestra "Cargar mensajes anteriores" arriba del hilo. */
  hasOlderMessages?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void;
  contact: Contact | null;
  myMembershipId: string;
  /** 'OWNER' habilita liberar/asignar cualquier conversación, no solo la propia (BR-022/BR-023 ampliadas). */
  myRole: string;
  actionPending: boolean;
  actionError: string | null;
  onTakeOver: () => void;
  onRelease: () => void;
  onTransfer: (targetMembershipId: string) => void;
  onSend: (text: string) => Promise<boolean>;
  /** Adjunto (imagen/video/audio/documento) — mismo contrato de retorno que `onSend`. */
  onSendMedia: (file: File, caption: string) => Promise<boolean>;
  /** true = el último envío manual falló por estar fuera de la ventana de 24h de Meta Cloud API (BR-030). */
  outsideServiceWindow: boolean;
  onSendTemplate: (templateId: string, parameters: string[]) => Promise<boolean>;
  onDismissTemplateRequirement: () => void;
  className?: string;
  onBack?: () => void;
  onOpenContact?: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Alto del hilo justo antes de pedir mensajes anteriores, para que al insertarlos arriba la
  // vista no salte (se mantiene el mismo mensaje en pantalla).
  const scrollHeightBeforeOlder = useRef<number | null>(null);
  const composeRef = useRef<HTMLDivElement>(null);
  const draftInputRef = useRef<HTMLTextAreaElement>(null);
  const { config: agentConfig } = useAgentConfig();

  // Pila flotante de mensajes rápidos (2026-09-03, a pedido del usuario): escribir "/" al
  // inicio del cuadro de texto abre el selector; Escape o un clic afuera lo cierra hasta
  // que el asesor vuelva a escribir. La lista se filtra por el texto tras la "/".
  const { quickReplies, loading: quickRepliesLoading, saving: quickRepliesSaving, error: quickRepliesError, create: createQuickReply, update: updateQuickReply, remove: removeQuickReply } = useQuickReplies();
  const [quickReplyDismissed, setQuickReplyDismissed] = useState(false);
  const [quickReplyHighlight, setQuickReplyHighlight] = useState(0);
  const quickReplyQuery = draft.startsWith('/') ? draft.slice(1) : null;
  const quickReplyOpen = quickReplyQuery !== null && !quickReplyDismissed;
  const filteredQuickReplies = useMemo(() => {
    if (quickReplyQuery === null) return [];
    const q = quickReplyQuery.trim().toLowerCase();
    if (!q) return quickReplies;
    return quickReplies.filter(
      (item) => item.shortcut.toLowerCase().includes(q) || item.content.toLowerCase().includes(q)
    );
  }, [quickReplies, quickReplyQuery]);
  // Se acota en vez de resetear por efecto: si la lista se achica al filtrar, el resaltado
  // nunca queda apuntando fuera de rango.
  const quickReplyHighlightIndex = Math.min(quickReplyHighlight, Math.max(filteredQuickReplies.length - 1, 0));

  useEffect(() => {
    if (!quickReplyOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (composeRef.current && !composeRef.current.contains(e.target as Node)) {
        setQuickReplyDismissed(true);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [quickReplyOpen]);

  function handleDraftChange(value: string) {
    setDraft(value);
    setQuickReplyDismissed(false);
    setQuickReplyHighlight(0);
  }

  function selectQuickReply(item: QuickReply) {
    setDraft(item.content);
    setQuickReplyDismissed(true);
    draftInputRef.current?.focus();
  }

  function handleDraftKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Enter inserta un salto de línea (comportamiento nativo del textarea, sin interceptar) —
    // enviar es Ctrl+Enter/Cmd+Enter o el botón, a pedido explícito del usuario (2026-09-22),
    // para poder escribir un mensaje de varias líneas sin arriesgar un envío a medio escribir.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.currentTarget.form?.requestSubmit();
      return;
    }
    if (!quickReplyOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setQuickReplyDismissed(true);
      return;
    }
    if (filteredQuickReplies.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setQuickReplyHighlight((i) => Math.min(i + 1, filteredQuickReplies.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setQuickReplyHighlight((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      selectQuickReply(filteredQuickReplies[quickReplyHighlightIndex]);
    }
  }
  const agentName = agentConfig?.agentName || 'IA';
  // Un mismo contacto puede pasar por varios asesores distintos (uno responde, se
  // libera a la IA, se escala de nuevo y lo toma otro) — se identifica cada mensaje
  // ADVISOR con el nombre de quien lo envió, no solo con la etiqueta genérica.
  const { members } = useTeamMembers();
  const advisorNameById = useMemo(
    () => new Map(members.map((m) => [m.id, m.name || m.email || 'Asesor'])),
    [members]
  );

  // Solo baja al final cuando cambia el último mensaje (uno nuevo, o se abrió otra conversación) —
  // no cuando se cargan mensajes anteriores arriba.
  const lastMessageId = messages[messages.length - 1]?.id;
  const firstMessageId = messages[0]?.id;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [lastMessageId]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && scrollHeightBeforeOlder.current !== null) {
      el.scrollTop += el.scrollHeight - scrollHeightBeforeOlder.current;
      scrollHeightBeforeOlder.current = null;
    }
  }, [firstMessageId]);

  // El cuadro de texto crece con el contenido (el texto pasa a la línea siguiente al llegar
  // al borde derecho) hasta un máximo, a partir del cual hace scroll interno.
  useLayoutEffect(() => {
    const el = draftInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft, conversation]);

  function handleLoadOlder() {
    scrollHeightBeforeOlder.current = scrollRef.current?.scrollHeight ?? null;
    onLoadOlder?.();
  }

  // URL local (blob:) solo para la vista previa antes de enviar — no tiene relación con
  // `message.mediaUrl` (ese lo sirve el backend recién después de que el envío se confirma).
  const attachedPreviewUrl = useMemo(() => {
    if (!attachedFile || !attachedFile.type.startsWith('image/')) return null;
    return URL.createObjectURL(attachedFile);
  }, [attachedFile]);
  useEffect(() => {
    return () => {
      if (attachedPreviewUrl) URL.revokeObjectURL(attachedPreviewUrl);
    };
  }, [attachedPreviewUrl]);

  function handleAttachClick() {
    fileInputRef.current?.click();
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setAttachError('El archivo supera el límite de 20MB.');
      return;
    }
    setAttachError(null);
    setAttachedFile(file);
  }

  function clearAttachment() {
    setAttachedFile(null);
    setAttachError(null);
  }

  if (!conversation) {
    return (
      <div className={`flex-1 flex-col bg-app ${className}`}>
        <EmptyState
          icon={<MessageSquareIcon className="size-6" />}
          title="Selecciona una conversación"
          description="Elige una conversación de la bandeja para ver el hilo completo."
        />
      </div>
    );
  }

  // Cuando el agente escala (Conversation.escalateToHuman en el backend), el mode ya
  // queda en HUMAN pero sin asesor asignado (status WAITING) — sigue siendo tomable.
  const isUnassignedHuman = conversation.mode === 'HUMAN' && !conversation.currentAssigneeMembershipId;
  const canTakeOver = conversation.mode === 'AI' || conversation.mode === 'HYBRID' || isUnassignedHuman;
  const isMine = conversation.currentAssigneeMembershipId === myMembershipId;
  const isOwner = myRole === 'OWNER';
  // Si otro asesor tiene la conversación asignada, solo él puede liberarla a la IA —
  // sin asignar (recién escalada, WAITING) cualquiera puede hacerlo, nadie es "dueño" todavía.
  // El OWNER es la única excepción: puede forzarlo sin ser quien la tiene asignada.
  const canRelease = conversation.mode !== 'AI' && (isMine || !conversation.currentAssigneeMembershipId || isOwner);
  const canSend = conversation.mode === 'HUMAN' && isMine;
  // Transferir solo tiene sentido sobre una conversación que el propio asesor tiene
  // asignada, y solo si hay a quién pasársela — en una organización de un solo
  // miembro (el owner solo) la lista de destinos queda vacía y el botón no aparece.
  // El OWNER puede además asignar cualquier conversación (incluida una en modo AI/sin
  // asignar, o la de otro asesor) directamente a un asesor específico.
  const transferCandidates = members.filter((m) => m.id !== myMembershipId && m.active);
  const canTransfer = (isMine || isOwner) && transferCandidates.length > 0 && conversation.mode !== 'PAUSED';
  const label = contact?.name || contact?.phone || 'Contacto sin nombre';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (attachedFile) {
      const sent = await onSendMedia(attachedFile, draft);
      // Solo se limpia si de verdad se envió — si falla, el asesor no pierde el archivo ni el caption.
      if (sent) {
        setDraft('');
        clearAttachment();
      }
      return;
    }
    if (!draft.trim()) return;
    const sent = await onSend(draft);
    // Solo se limpia si de verdad se envió — si falla, el asesor no pierde lo que escribió.
    if (sent) setDraft('');
  }

  return (
    <div className={`h-full flex-1 flex-col bg-app ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-y-[var(--space-4)] border-b border-border bg-surface px-[var(--space-8)] py-[var(--space-6)]">
        <div className="flex min-w-0 items-center gap-[var(--space-4)]">
          <button
            type="button"
            onClick={onBack}
            aria-label="Volver a la bandeja"
            className="-ml-2 shrink-0 rounded-md p-2 text-secondary hover:bg-app hover:text-ink lg:hidden"
          >
            <ChevronLeftIcon className="size-[18px]" />
          </button>
          <div className="flex min-w-0 items-center gap-[var(--space-6)]">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-semibold text-on-brand">
              {initials(contact?.name, contact?.phone ?? '?')}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{label}</p>
              <p className="truncate text-xs text-secondary">
                {MODE_LABELS[conversation.mode]} · {STATUS_LABELS[conversation.status]}
              </p>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-[var(--space-5)]">
          <button
            type="button"
            onClick={onOpenContact}
            aria-label="Ver información del contacto"
            className="rounded-md p-2 text-secondary hover:bg-app hover:text-ink lg:hidden"
          >
            <InfoIcon className="size-[18px]" />
          </button>
          {canTakeOver && (
            <button
              type="button"
              onClick={onTakeOver}
              disabled={actionPending}
              className="rounded-md bg-brand px-[var(--space-6)] py-[var(--space-4)] text-xs font-semibold text-on-brand hover:bg-brand-hover disabled:opacity-50"
            >
              Tomar conversación
            </button>
          )}
          {canTransfer && (
            <TransferMenu
              members={transferCandidates}
              disabled={actionPending}
              onSelect={onTransfer}
              assigningOthers={!isMine}
            />
          )}
          {canRelease && (
            <button
              type="button"
              onClick={onRelease}
              disabled={actionPending}
              className="flex items-center gap-[var(--space-3)] rounded-md border border-border px-[var(--space-6)] py-[var(--space-4)] text-xs font-semibold text-ink hover:bg-app disabled:opacity-50"
            >
              <BotIcon className="size-3" />
              Liberar a {agentName}
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <p className="border-b border-danger/30 bg-danger-bg px-[var(--space-8)] py-[var(--space-4)] text-xs text-danger">
          {actionError}
        </p>
      )}

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-[var(--space-8)] py-[var(--space-7)]">
        <div className="flex flex-col gap-[var(--space-7)]">
          {hasOlderMessages && onLoadOlder && (
            <button
              type="button"
              onClick={handleLoadOlder}
              disabled={loadingOlder}
              className="self-center rounded-full border border-border bg-surface px-[var(--space-6)] py-[var(--space-3)] text-xs font-semibold text-secondary hover:text-ink disabled:opacity-50"
            >
              {loadingOlder ? 'Cargando...' : 'Cargar mensajes anteriores'}
            </button>
          )}
          {messages.map((message) => (
            <ChatBubble
              key={message.id}
              message={message}
              agentName={agentName}
              advisorName={message.senderMembershipId ? (advisorNameById.get(message.senderMembershipId) ?? 'Asesor') : null}
              onOpenImage={setLightboxUrl}
            />
          ))}
          <div ref={bottomRef} />
        </div>
      </div>

      <ImageLightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />

      <div ref={composeRef} className="relative border-t border-border bg-surface p-[var(--space-7)]">
        {canSend && outsideServiceWindow ? (
          <TemplateSendPanel
            channelId={conversation.channelId}
            contactName={contact?.name ?? null}
            draft={draft}
            pending={actionPending}
            onSend={onSendTemplate}
            onCancel={onDismissTemplateRequirement}
          />
        ) : (
          <>
            {canSend && quickReplyOpen && (
              <QuickReplyPicker
                query={quickReplyQuery ?? ''}
                items={filteredQuickReplies}
                allCount={quickReplies.length}
                highlightedIndex={quickReplyHighlightIndex}
                onHighlight={setQuickReplyHighlight}
                onSelect={selectQuickReply}
                onClose={() => setQuickReplyDismissed(true)}
                loading={quickRepliesLoading}
                saving={quickRepliesSaving}
                error={quickRepliesError}
                onCreate={createQuickReply}
                onUpdate={updateQuickReply}
                onDelete={removeQuickReply}
              />
            )}
            <form onSubmit={handleSubmit}>
              {canSend ? (
                <div className="flex flex-col gap-[var(--space-4)]">
                  {attachError && <p className="text-xs text-danger">{attachError}</p>}
                  {attachedFile && (
                    <AttachmentPreview file={attachedFile} previewUrl={attachedPreviewUrl} onRemove={clearAttachment} />
                  )}
                  <div className="flex items-end gap-[var(--space-6)]">
                    <input ref={fileInputRef} type="file" hidden onChange={handleFileSelected} />
                    <button
                      type="button"
                      onClick={handleAttachClick}
                      disabled={actionPending}
                      aria-label="Adjuntar imagen o archivo"
                      className="flex size-10 shrink-0 items-center justify-center rounded-full text-secondary hover:bg-app hover:text-ink disabled:opacity-50"
                    >
                      <PaperclipIcon className="size-[18px]" />
                    </button>
                    <textarea
                      ref={draftInputRef}
                      rows={1}
                      value={draft}
                      onChange={(e) => handleDraftChange(e.target.value)}
                      onKeyDown={handleDraftKeyDown}
                      placeholder={
                        attachedFile
                          ? 'Agrega un mensaje (opcional)...'
                          : 'Usa / para mensajes rápidos'
                      }
                      className="min-h-10 flex-1 resize-none rounded-[var(--radius-lg)] bg-app px-[var(--space-8)] py-[var(--space-5)] text-sm leading-5 text-ink placeholder-secondary focus:outline-none focus:ring-2 focus:ring-brand"
                    />
                    <button
                      type="submit"
                      disabled={actionPending || (!attachedFile && !draft.trim())}
                      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand hover:bg-brand-hover disabled:opacity-50"
                    >
                      <SendIcon className="size-[18px]" />
                    </button>
                  </div>
                  <p className="pl-[52px] text-[10px] text-secondary">Enter para salto de línea · Ctrl+Enter para enviar</p>
                </div>
              ) : (
                <p className="text-center text-xs text-secondary">
                  {conversation.mode === 'HUMAN' && !isMine
                    ? conversation.currentAssigneeMembershipId
                      ? 'Otro asesor tiene esta conversación asignada.'
                      : 'Esperando respuesta de un asesor. Toma la conversación para responder manualmente.'
                    : 'Toma la conversación para responder manualmente.'}
                </p>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );
}

function TransferMenu({
  members,
  disabled,
  onSelect,
  assigningOthers = false,
}: {
  members: Membership[];
  disabled: boolean;
  onSelect: (targetMembershipId: string) => void;
  /** true = el OWNER está asignando una conversación que no es la suya (BR-022 ampliado), no transfiriendo la propia. */
  assigningOthers?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<Membership | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        className="flex items-center gap-[var(--space-3)] rounded-md border border-border px-[var(--space-6)] py-[var(--space-4)] text-xs font-semibold text-ink hover:bg-app disabled:opacity-50"
      >
        <UsersIcon className="size-3" />
        {assigningOthers ? 'Asignar' : 'Transferir'}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-10 mt-[var(--space-3)] w-56 rounded-md border border-border bg-surface py-[var(--space-3)] shadow-sm">
          {members.map((member) => (
            <button
              key={member.id}
              type="button"
              onClick={() => {
                setOpen(false);
                setPendingTarget(member);
              }}
              className="block w-full truncate px-[var(--space-6)] py-[var(--space-4)] text-left text-xs text-ink hover:bg-app"
            >
              {member.name || member.email || 'Asesor'}
            </button>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={pendingTarget !== null}
        title={assigningOthers ? 'Asignar conversación' : 'Transferir conversación'}
        description={
          assigningOthers
            ? `¿Asignar esta conversación a ${pendingTarget?.name || pendingTarget?.email || 'este asesor'}?`
            : `¿Transferir esta conversación a ${pendingTarget?.name || pendingTarget?.email || 'este asesor'}? Dejarás de poder responderla hasta que te la transfieran de vuelta.`
        }
        confirmLabel={assigningOthers ? 'Asignar' : 'Transferir'}
        pending={disabled}
        onConfirm={() => {
          if (!pendingTarget) return;
          const targetId = pendingTarget.id;
          setPendingTarget(null);
          onSelect(targetId);
        }}
        onCancel={() => setPendingTarget(null)}
      />
    </div>
  );
}

function ChatBubble({
  message,
  agentName,
  advisorName,
  onOpenImage,
}: {
  message: Message;
  agentName: string;
  advisorName: string | null;
  onOpenImage: (url: string) => void;
}) {
  const time = formatChatTimestamp(message.sentAt);

  const isInbound = message.direction === 'INBOUND';
  // SYSTEM es el aviso de transferencia que el propio agente envía al escalar — es su
  // decisión, aunque el texto sea fijo, así que se muestra igual que una respuesta de IA.
  const isAi = message.senderType === 'AI' || message.senderType === 'SYSTEM';
  const isAdvisor = message.senderType === 'ADVISOR';

  const bubbleClass = isInbound
    ? 'bg-surface border border-border text-ink self-start rounded-tl-[var(--radius-sm)]'
    : isAi
      ? 'bg-info-bg text-ink self-end rounded-tr-[var(--radius-sm)]'
      : 'bg-success-bg text-ink self-end rounded-tr-[var(--radius-sm)]';

  return (
    <div
      className={`relative flex max-w-[70%] flex-col gap-1 rounded-[var(--radius-lg)] p-[var(--space-6)] ${bubbleClass}`}
    >
      {message.reactionEmoji && (
        // Pegada a la burbuja reaccionada, como en WhatsApp real — antes se guardaba como un
        // mensaje suelto sin relación con el original (hallazgo en vivo 2026-09-30).
        <span
          className="absolute -bottom-2 -right-2 flex size-5 items-center justify-center rounded-full border border-border bg-surface text-xs shadow-sm"
          title={`Reaccionó con ${message.reactionEmoji}`}
        >
          {message.reactionEmoji}
        </span>
      )}
      {isAi && (
        <span className="flex items-center gap-1 text-[10px] font-semibold uppercase text-info">
          <BotIcon className="size-3" /> {agentName}
        </span>
      )}
      {isAdvisor && advisorName && (
        <span className="flex items-center gap-1 text-[10px] font-semibold uppercase text-success">
          <UserIcon className="size-3" /> {advisorName}
        </span>
      )}
      <MessageAttachment message={message} onOpenImage={onOpenImage} />
      {!isAutoGeneratedAttachmentCaption(message) && (
        <p className="whitespace-pre-wrap text-sm">{formatWhatsAppText(message.content)}</p>
      )}
      <span className="flex items-center justify-end gap-1 self-end">
        <p className="text-[10px] text-secondary">{time}</p>
        {!isInbound && <DeliveryStatusIndicator message={message} />}
      </span>
    </div>
  );
}

/**
 * Reproduce los checks de WhatsApp a partir de `Message.deliveryStatus` (api-crmws,
 * llenado por el webhook `statuses` de Meta) — antes de esto no había ningún indicio en
 * el chat de que una plantilla `MARKETING` aceptada por Meta nunca llegó al contacto
 * (incidente real 2026-09-23, ver BR-030 en business-rules.md): la burbuja se veía
 * idéntica a la de un mensaje sí entregado. Solo aplica a mensajes OUTBOUND; Baileys se
 * queda en SENT para siempre (un solo check), porque ese canal nunca reporta más que eso.
 */
function DeliveryStatusIndicator({ message }: { message: Message }) {
  switch (message.deliveryStatus) {
    case 'SENT':
      return (
        <span title="Enviado">
          <CheckIcon className="size-3 shrink-0 text-secondary" aria-label="Enviado" />
        </span>
      );
    case 'DELIVERED':
      return (
        <span title="Entregado">
          <CheckCheckIcon className="size-3 shrink-0 text-secondary" aria-label="Entregado" />
        </span>
      );
    case 'READ':
      return (
        <span title="Leído">
          <CheckCheckIcon className="size-3 shrink-0 text-info" aria-label="Leído" />
        </span>
      );
    case 'FAILED':
      return (
        <span title={message.deliveryFailureReason || 'Meta no pudo entregar este mensaje'}>
          <AlertTriangleIcon className="size-3 shrink-0 text-danger" aria-label="No entregado" />
        </span>
      );
    default:
      return null;
  }
}

/**
 * Texto que api-crmws sintetiza para adjuntos sin caption (ver
 * Message.placeholderFor en api-crmws) — se oculta porque ya es redundante
 * con el propio adjunto renderizado arriba.
 */
const AUTO_GENERATED_ATTACHMENT_CAPTIONS = new Set([
  '[Imagen adjunta]',
  '[Video adjunto]',
  '[Audio adjunto]',
  '[Documento adjunto]',
  '[Sticker adjunto]',
  '[Adjunto]',
]);

function isAutoGeneratedAttachmentCaption(message: Message): boolean {
  return AUTO_GENERATED_ATTACHMENT_CAPTIONS.has(message.content);
}

/**
 * Antes de este componente, un mensaje multimedia sin `mediaUrl` (descarga fallida — ver
 * comentario "best-effort" en `MetaMediaDownloadService.java`) o con un `messageType` no
 * soportado por el switch de abajo (ubicación, tarjeta de contacto, encuesta — Baileys los
 * normaliza a `OTHER`, ver `CRMWS_MESSAGE_TYPES` en `incomingMessageService.js`) desaparecía
 * del todo: `MessageAttachment` devolvía `null` y el caption sintetizado también se ocultaba por
 * `isAutoGeneratedAttachmentCaption` — la burbuja quedaba vacía, solo con la hora, sin ningún
 * indicio de que había llegado algo. Reportado en vivo 2026-09-27.
 */
function AttachmentUnavailable() {
  return (
    <div className="flex items-center gap-[var(--space-4)] rounded-[var(--radius-sm)] bg-black/5 px-[var(--space-6)] py-[var(--space-4)] text-secondary">
      <FileIcon className="size-4 shrink-0" />
      <span className="text-xs italic">Adjunto no disponible en el panel</span>
    </div>
  );
}

function MessageAttachment({
  message,
  onOpenImage,
}: {
  message: Message;
  onOpenImage: (url: string) => void;
}) {
  if (message.messageType === 'TEXT') return null;
  if (!message.mediaUrl) return <AttachmentUnavailable />;

  switch (message.messageType) {
    case 'IMAGE':
    case 'STICKER': {
      const mediaUrl = message.mediaUrl;
      return (
        <button
          type="button"
          onClick={() => onOpenImage(mediaUrl)}
          aria-label="Ampliar imagen"
          className="group relative block overflow-hidden rounded-[var(--radius-sm)]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- viene de un host dinámico (gateway de WhatsApp), no del propio sitio */}
          <img src={mediaUrl} alt="Imagen adjunta" className="max-w-full rounded-[var(--radius-sm)]" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/30 group-hover:opacity-100">
            <ZoomInIcon className="size-6 text-white" />
          </span>
        </button>
      );
    }
    case 'VIDEO':
      return (
        <video src={message.mediaUrl} controls className="max-w-full rounded-[var(--radius-sm)]">
          Tu navegador no soporta la reproducción de video.
        </video>
      );
    case 'AUDIO':
      return (
        <audio src={message.mediaUrl} controls className="max-w-full">
          Tu navegador no soporta la reproducción de audio.
        </audio>
      );
    case 'DOCUMENT':
    default: {
      // El default (messageType OTHER con mediaUrl igual presente) cubre un adjunto que sí se
      // descargó pero cuyo tipo no reconoce este switch — mejor ofrecer el link crudo que
      // esconderlo del todo.
      const label = message.mediaFilename || documentLabel(message.mediaUrl);
      return (
        <a
          href={downloadUrl(message.mediaUrl, message.mediaFilename)}
          target="_blank"
          rel="noreferrer"
          download={message.mediaFilename ?? undefined}
          className="text-sm text-info underline"
        >
          {label}
        </a>
      );
    }
  }
}

function ImageLightbox({ url, onClose }: { url: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!url) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [url, onClose]);

  if (!url) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-[var(--space-8)]"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar imagen"
        className="absolute right-[var(--space-8)] top-[var(--space-8)] rounded-full bg-black/40 p-2 text-white hover:bg-black/60"
      >
        <XIcon className="size-5" />
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element -- viene de un host dinámico (gateway de WhatsApp), no del propio sitio */}
      <img
        src={url}
        alt="Imagen ampliada"
        className="max-h-full max-w-full rounded-[var(--radius-sm)] object-contain"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}

function AttachmentPreview({
  file,
  previewUrl,
  onRemove,
}: {
  file: File;
  previewUrl: string | null;
  onRemove: () => void;
}) {
  return (
    <div className="flex items-center gap-[var(--space-5)] rounded-[var(--radius-lg)] bg-app px-[var(--space-6)] py-[var(--space-4)]">
      {previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- vista previa local (blob:) antes de enviar, no un asset del sitio
        <img src={previewUrl} alt="" className="size-10 shrink-0 rounded-[var(--radius-sm)] object-cover" />
      ) : (
        <div className="flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-surface text-secondary">
          <FileIcon className="size-4" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-ink">{file.name}</p>
        <p className="text-[10px] text-secondary">{formatFileSize(file.size)}</p>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Quitar adjunto"
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-secondary hover:bg-surface hover:text-ink"
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * El nombre en disco es interno (aleatorio en Meta, prefijado con el id del mensaje en Baileys) —
 * sin decirle al servidor qué nombre real usar, Chrome ignora el atributo `download` en un enlace
 * de otro origen (el media se sirve desde el backend/gateway, no desde este propio sitio) y guarda
 * la descarga con un nombre distinto al que el chat muestra (reportado en vivo 2026-09-27).
 * `MetaMediaController`/`service-whatsapp` leen este query param y mandan `Content-Disposition`.
 */
function downloadUrl(mediaUrl: string, mediaFilename: string | null): string {
  if (!mediaFilename) return mediaUrl;
  const separator = mediaUrl.includes('?') ? '&' : '?';
  return `${mediaUrl}${separator}download=${encodeURIComponent(mediaFilename)}`;
}

function documentLabel(mediaUrl: string): string {
  const lastSegment = mediaUrl.split('/').pop();
  if (!lastSegment) return 'Documento adjunto';
  try {
    return decodeURIComponent(lastSegment);
  } catch {
    return lastSegment;
  }
}
