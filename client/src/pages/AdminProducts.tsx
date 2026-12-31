import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { useState, useRef, useCallback, useEffect } from "react";
import { toast } from "sonner";
import { Plus, Trash2, Edit2, ChevronDown, ChevronUp, GripVertical, Eye, EyeOff, Save, X, HelpCircle, DollarSign, Package, ImagePlus, Loader2, FileText, Settings2, Palette, Gift, Volume2, Upload, Headphones, Copy } from "lucide-react";
import AdminHeader from "@/components/AdminHeader";
import ProductManifestEditor from "@/components/ProductManifestEditor";
import StorefrontWallpaperEditor, { type StorefrontWallpaperDraft } from "@/components/StorefrontWallpaperEditor";
import React from "react";
import { getFinishAfterTargets, resolveFinishAfterTarget } from "@/lib/conditionalQuestionFlow";

const whiteInputStyle: React.CSSProperties = {
  backgroundColor: '#ffffff', color: '#000000', fontSize: '14px',
  border: '2px solid #555', borderRadius: '8px',
  padding: '8px 12px', width: '100%', outline: 'none', fontWeight: 500,
};

const QUESTION_PROMPT_AUDIO_MIME_TYPES = new Set(['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg']);

async function readQuestionPromptAudio(file: File): Promise<{ data: string; mimeType: string }> {
  if (!QUESTION_PROMPT_AUDIO_MIME_TYPES.has(file.type)) {
    throw new Error('Use um áudio WEBM, OGG, M4A ou MP3.');
  }
  if (file.size === 0 || file.size > 12 * 1024 * 1024) {
    throw new Error('O áudio deve ter até 12 MB.');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o áudio.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
  return { data: dataUrl.split(',')[1] || '', mimeType: file.type };
}

type DocumentType = {
  id: number; optionId: number; label: string; exampleImageUrl: string | null; inputSource: string; sortOrder: number;
};

type QuestionType = {
  id: number; productId: number; optionId: number | null; question: string;
  fieldType: string; options: string | null; isRequired: number; sortOrder: number;
  helpText: string | null; audioMinDurationSeconds: number; audioMaxDurationSeconds: number;
  allowAudioRerecord: number; allowAudioFileUpload: number;
  questionPresentation: 'text' | 'audio'; questionAudioUrl: string | null; questionAudioStorageKey: string | null;
  showQuestionTextWithAudio: number;
  parentQuestionId: number | null; triggerOption: string | null;
};

type WarrantyTierType = {
  id: number; optionId: number; warrantyType: string; warrantyValue: number;
  warrantyLabel: string | null; price: string; originalPrice: string | null;
  sortOrder: number; isActive: number;
};

type OptionType = {
  id: number; productId: number; label: string; price: string; originalPrice: string | null; type: string;
  sortOrder: number; isActive: number;
  requireProfilePhoto: number; requireCarDocument: number; requireAlvara: number;
  requireCondutaxi: number; requireVehicle2016: number; isPdfOnly: number;
  showYearField: number; docNameMode: string; docCustomName: string | null;
  questions: QuestionType[];
  documents: DocumentType[];
  warrantyTiers?: WarrantyTierType[];
  cardBorderColor?: string | null; cardBgColor?: string | null; cardTextColor?: string | null;
  cardButtonColor?: string | null; cardAccentColor?: string | null;
  cardBackgroundImageUrl?: string | null; cardBackgroundOpacity?: number | null;
  autoScheduleEnabled?: number;
};

type ProductWithRelations = {
  id: number; name: string; description: string | null; iconUrl: string | null;
  buttonText: string; requireProfilePhoto: number; requireCarDocument: number;
  requireAlvara: number; requireCondutaxi: number; requireVehicle2016: number;
  isPdfOnly: number; showYearField: number; cardColor: string | null;
  cardBgColor: string | null; cardTextColor: string | null; cardBtnColor: string | null;
  cardBackgroundImageUrl?: string | null; cardBackgroundOpacity?: number | null;
  badgeBgColor?: string | null; badgeTextColor?: string | null; badgeBorderColor?: string | null;
  badgeSize?: string | null; badgeAlign?: string | null;
  isActive: number; sortOrder: number;
  options: OptionType[];
};

function wallpaperDraft(source: Partial<StorefrontWallpaperDraft> = {}): StorefrontWallpaperDraft {
  return { cardBackgroundImageUrl: source.cardBackgroundImageUrl ?? null, cardBackgroundOpacity: source.cardBackgroundOpacity ?? null };
}

const PRESET_COLORS = [
  { label: 'Roxo', value: '#7c3aed' },
  { label: 'Azul', value: '#2563eb' },
  { label: 'Cyan', value: '#06b6d4' },
  { label: 'Verde', value: '#16a34a' },
  { label: 'Amarelo', value: '#ca8a04' },
  { label: 'Laranja', value: '#ea580c' },
  { label: 'Vermelho', value: '#dc2626' },
  { label: 'Rosa', value: '#db2777' },
  { label: 'Branco', value: '#ffffff' },
];

function ColorPicker({ label, value, onChange, defaultDisplay }: { label: string; value: string; onChange: (v: string) => void; defaultDisplay?: string }) {
  const [showPicker, setShowPicker] = useState(!!value);
  return (
    <div>
      <label className="text-[10px] text-gray-400 block mb-1">{label}</label>
      {!showPicker && !value ? (
        <button type="button" onClick={() => setShowPicker(true)} className="text-[10px] text-purple-400 hover:text-purple-300 border border-dashed border-purple-500/30 rounded px-2 py-1 hover:bg-purple-500/10 transition-colors">
          + Personalizar
        </button>
      ) : (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <input type="color" value={value || '#7c3aed'} onChange={e => onChange(e.target.value)} className="w-7 h-7 rounded border-2 border-gray-600 cursor-pointer" />
            <span className="text-[10px] text-gray-400">{value || (defaultDisplay || 'Padrão')}</span>
            <button type="button" onClick={() => { onChange(''); setShowPicker(false); }} className="text-[10px] text-red-400 hover:text-red-300">X</button>
          </div>
          <div className="flex flex-wrap gap-1">
            {PRESET_COLORS.map(c => (
              <button key={c.value} type="button" onClick={() => onChange(c.value)} className={`w-4 h-4 rounded-full border ${value === c.value ? 'border-white ring-1 ring-white' : 'border-gray-600'}`} style={{ backgroundColor: c.value }} title={c.label} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ImageUploader({ productId, currentUrl, onUploaded }: { productId: number; currentUrl: string | null; onUploaded: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const uploadMut = trpc.products.uploadImage.useMutation({
    onSuccess: (data) => {
      if (data.success) { toast.success("Imagem enviada!"); setPreview(null); onUploaded(); }
      else toast.error(data.message || "Erro ao enviar imagem");
      setUploading(false);
    },
    onError: () => { toast.error("Erro ao enviar imagem"); setUploading(false); },
  });

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error("Selecione uma imagem"); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error("Máx 5MB"); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      setPreview(result);
      setUploading(true);
      uploadMut.mutate({ productId, imageBase64: result.split(',')[1], mimeType: file.type });
    };
    reader.readAsDataURL(file);
  };

  const displayUrl = preview || currentUrl;
  return (
    <div className="flex items-center gap-4">
      <div onClick={() => !uploading && fileRef.current?.click()} className="relative w-20 h-20 rounded-xl border-2 border-dashed border-purple-500/50 flex items-center justify-center cursor-pointer hover:border-purple-400 hover:bg-purple-500/10 transition-all overflow-hidden group" title="Clique para enviar imagem">
        {displayUrl ? (<><img src={displayUrl} alt="Card" className="w-full h-full object-cover rounded-xl" /><div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-xl"><ImagePlus className="w-5 h-5 text-white" /></div></>) : (<div className="flex flex-col items-center gap-1 text-purple-400"><ImagePlus className="w-6 h-6" /><span className="text-[10px]">FOTO</span></div>)}
        {uploading && (<div className="absolute inset-0 bg-black/70 flex items-center justify-center rounded-xl"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>)}
      </div>
      <input ref={fileRef} type="file" accept="image/*" onChange={handleFile} className="hidden" />
      <div className="flex-1 text-xs text-gray-400">{displayUrl ? <span className="text-green-400">Imagem definida</span> : <span>Clique no quadrado para enviar a foto do card</span>}</div>
    </div>
  );
}

const docModes = [
  { value: 'none', label: 'Nenhum' },
  { value: 'random', label: 'Nome Aleatório' },
  { value: 'first_name', label: 'Primeiro Nome' },
  { value: 'full_name', label: 'Nome Completo' },
  { value: 'custom', label: 'Nome Personalizado' },
];


type OptionPriceModelType = {
  id: number; optionId: number; label: string; price: string; originalPrice: string | null;
  promoEndsAt: number | null; sortOrder: number; isActive: number;
  vipAccessMode: 'all' | 'benefit' | 'vip_only'; vipDiscountType: 'percentage' | 'fixed';
  vipDiscountValue: number; vipHighlight: number; vipHighlightText: string | null;
};

function OptionPriceModelRow({ model, onChanged }: { model: OptionPriceModelType; onChanged: () => void }) {
  const [label, setLabel] = useState(model.label);
  const [principalPrice, setPrincipalPrice] = useState(model.originalPrice?.trim() ? model.originalPrice : model.price);
  const [promotionalPrice, setPromotionalPrice] = useState(model.originalPrice?.trim() ? model.price : '');
  const [promoEndsAt, setPromoEndsAt] = useState(model.promoEndsAt ? new Date(model.promoEndsAt).toISOString().slice(0, 16) : '');
  const [active, setActive] = useState(model.isActive === 1);
  const [vipAccessMode, setVipAccessMode] = useState<'all' | 'benefit' | 'vip_only'>(model.vipAccessMode || 'all');
  const [vipDiscountType, setVipDiscountType] = useState<'percentage' | 'fixed'>(model.vipDiscountType || 'percentage');
  const [vipDiscountValue, setVipDiscountValue] = useState(String(model.vipDiscountValue || ''));
  const [vipHighlight, setVipHighlight] = useState(model.vipHighlight === 1);
  const [vipHighlightText, setVipHighlightText] = useState(model.vipHighlightText || 'VIP');

  useEffect(() => {
    setLabel(model.label);
    setPrincipalPrice(model.originalPrice?.trim() ? model.originalPrice : model.price);
    setPromotionalPrice(model.originalPrice?.trim() ? model.price : '');
    setPromoEndsAt(model.promoEndsAt ? new Date(model.promoEndsAt).toISOString().slice(0, 16) : '');
    setActive(model.isActive === 1);
    setVipAccessMode(model.vipAccessMode || 'all');
    setVipDiscountType(model.vipDiscountType || 'percentage');
    setVipDiscountValue(String(model.vipDiscountValue || ''));
    setVipHighlight(model.vipHighlight === 1);
    setVipHighlightText(model.vipHighlightText || 'VIP');
  }, [model.id, model.label, model.price, model.originalPrice, model.promoEndsAt, model.isActive, model.vipAccessMode, model.vipDiscountType, model.vipDiscountValue, model.vipHighlight, model.vipHighlightText]);

  const updateMut = trpc.optionPriceModels.update.useMutation({
    onSuccess: () => {
      onChanged();
      toast.success('Categoria atualizada e sincronizada com o cliente!');
    },
  });
  const deleteMut = trpc.optionPriceModels.delete.useMutation({ onSuccess: onChanged });

  return (
    <div className="rounded-lg border border-cyan-500/20 bg-black/30 p-3 space-y-2">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
        <div><label className="text-[10px] text-cyan-300 block mb-1">Modelo / Categoria</label><input value={label} onChange={e => setLabel(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} /></div>
        <div><label className="text-[10px] text-orange-300 block mb-1">Valor Principal</label><input value={principalPrice} onChange={e => setPrincipalPrice(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} placeholder="Ex: 150,00" /></div>
        <div><label className="text-[10px] text-green-300 block mb-1">Valor Promocional</label><input value={promotionalPrice} onChange={e => setPromotionalPrice(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} placeholder="Opcional: 100,00" /></div>
        <div><label className="text-[10px] text-red-300 block mb-1">Fim da promoção</label><input type="datetime-local" value={promoEndsAt} onChange={e => setPromoEndsAt(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} /></div>
      </div>
      <div className="rounded-lg border border-amber-400/25 bg-amber-500/5 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-black text-amber-300">👑 VIP DESTE MODELO / CATEGORIA</p>
          {vipAccessMode !== 'all' && <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[9px] font-black text-amber-200">{vipAccessMode === 'vip_only' ? 'SOMENTE VIP' : 'BENEFÍCIO VIP'}</span>}
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
          <div><label className="text-[10px] text-gray-400 block mb-1">Acesso</label><select value={vipAccessMode} onChange={e => setVipAccessMode(e.target.value as any)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}><option value="all">Todos os clientes</option><option value="benefit">VIP com benefício</option><option value="vip_only">Somente VIP</option></select></div>
          <div><label className="text-[10px] text-gray-400 block mb-1">Tipo do benefício</label><select disabled={vipAccessMode === 'all'} value={vipDiscountType} onChange={e => setVipDiscountType(e.target.value as any)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', opacity: vipAccessMode === 'all' ? .5 : 1 }}><option value="percentage">Percentual (%)</option><option value="fixed">Valor fixo (R$)</option></select></div>
          <div><label className="text-[10px] text-gray-400 block mb-1">Desconto VIP</label><input disabled={vipAccessMode === 'all'} type="number" min="0" step="0.01" value={vipDiscountValue} onChange={e => setVipDiscountValue(e.target.value)} placeholder={vipDiscountType === 'percentage' ? 'Ex: 20' : 'Ex: 50'} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', opacity: vipAccessMode === 'all' ? .5 : 1 }} /></div>
          <div><label className="text-[10px] text-gray-400 block mb-1">Texto do destaque</label><input disabled={vipAccessMode === 'all' || !vipHighlight} value={vipHighlightText} onChange={e => setVipHighlightText(e.target.value)} placeholder="VIP" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', opacity: vipAccessMode === 'all' || !vipHighlight ? .5 : 1 }} /></div>
        </div>
        <label className="flex items-center gap-2 text-[11px] text-amber-200"><input type="checkbox" disabled={vipAccessMode === 'all'} checked={vipHighlight} onChange={e => setVipHighlight(e.target.checked)} /> Destacar este Modelo/Categoria como VIP para o cliente</label>
      </div>
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-[11px] text-gray-300"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} /> Ativo para o cliente</label>
        <div className="flex gap-2">
          <Button type="button" size="sm" className="bg-cyan-600 hover:bg-cyan-500 text-white" disabled={updateMut.isPending} onClick={() => { const principal = principalPrice.trim(); const promotional = promotionalPrice.trim(); if (!label.trim() || (!principal && !promotional)) { toast.error('Informe categoria e pelo menos um valor.'); return; } updateMut.mutate({ id: model.id, optionId: model.optionId, label: label.trim(), price: promotional || principal, originalPrice: promotional ? principal : '', promoEndsAt: promotional && promoEndsAt ? new Date(promoEndsAt).getTime() : null, sortOrder: model.sortOrder, isActive: active, vipAccessMode, vipDiscountType, vipDiscountValue: vipAccessMode === 'all' ? 0 : (parseFloat(vipDiscountValue) || 0), vipHighlight: vipAccessMode === 'all' ? false : vipHighlight, vipHighlightText: vipAccessMode === 'all' || !vipHighlight ? null : (vipHighlightText.trim() || 'VIP') }); }}><Save className="w-3 h-3 mr-1" /> Salvar</Button>
          <Button type="button" size="sm" variant="destructive" disabled={deleteMut.isPending} onClick={() => { if (confirm(`Excluir a categoria ${model.label}?`)) deleteMut.mutate({ id: model.id }); }}><Trash2 className="w-3 h-3" /></Button>
        </div>
      </div>
      <ProductManifestEditor storageKey={`price_model_manifest_${model.id}`} scopeLabel={`Modelo/Categoria: ${label || model.label}`} />
    </div>
  );
}

function OptionPriceModelsEditor({ optionId }: { optionId: number }) {
  const utils = trpc.useUtils();
  const query = trpc.optionPriceModels.list.useQuery({ optionId });
  const settingsQuery = trpc.optionPriceModels.getSettings.useQuery({ optionId });
  const [selectorLabel, setSelectorLabel] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newOriginalPrice, setNewOriginalPrice] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newPromoEndsAt, setNewPromoEndsAt] = useState('');
  const [newVipAccessMode, setNewVipAccessMode] = useState<'all' | 'benefit' | 'vip_only'>('all');
  const [newVipDiscountType, setNewVipDiscountType] = useState<'percentage' | 'fixed'>('percentage');
  const [newVipDiscountValue, setNewVipDiscountValue] = useState('');
  const [newVipHighlight, setNewVipHighlight] = useState(false);
  const [newVipHighlightText, setNewVipHighlightText] = useState('VIP');
  const refresh = () => {
    utils.optionPriceModels.list.invalidate({ optionId });
    utils.optionPriceModels.listActive.invalidate();
    utils.products.list.invalidate();
    utils.products.listActive.invalidate();
  };
  const updateSettingsMut = trpc.optionPriceModels.updateSettings.useMutation({ onSuccess: () => { utils.optionPriceModels.getSettings.invalidate({ optionId }); refresh(); toast.success('Nome do seletor atualizado!'); } });
  const createMut = trpc.optionPriceModels.create.useMutation({ onSuccess: () => { setNewLabel(''); setNewOriginalPrice(''); setNewPrice(''); setNewPromoEndsAt(''); setNewVipAccessMode('all'); setNewVipDiscountType('percentage'); setNewVipDiscountValue(''); setNewVipHighlight(false); setNewVipHighlightText('VIP'); refresh(); toast.success('Categoria de preço criada!'); } });
  const models = (query.data || []) as OptionPriceModelType[];

  return (
    <div className="rounded-xl border-2 border-cyan-500/30 bg-cyan-950/10 p-3 space-y-3">
      <div>
        <p className="text-sm font-black text-cyan-300">MODELOS / CATEGORIAS DE PREÇO</p>
        <p className="text-[10px] text-gray-400">Ficam dentro desta Opção de Compra. Quando houver categorias, o cliente precisa escolher uma antes de ver/usar o valor.</p>
      </div>
      <div className="rounded-lg border border-cyan-500/20 bg-black/30 p-3">
        <label className="text-[10px] text-cyan-300 font-bold block mb-1">Nome do campo exibido ao cliente</label>
        <div className="flex gap-2">
          <input value={selectorLabel || settingsQuery.data?.selectorLabel || ''} onChange={e => setSelectorLabel(e.target.value)} placeholder="Ex: Escolha o tipo de serviço" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
          <Button type="button" size="sm" className="bg-cyan-600 hover:bg-cyan-500 text-white whitespace-nowrap" disabled={updateSettingsMut.isPending} onClick={() => { const value = (selectorLabel || settingsQuery.data?.selectorLabel || '').trim(); if (!value) { toast.error('Informe o nome do campo.'); return; } updateSettingsMut.mutate({ optionId, selectorLabel: value }); }}><Save className="w-3 h-3 mr-1" /> Salvar nome</Button>
        </div>
      </div>
      {query.isLoading ? <div className="text-xs text-gray-400 flex items-center gap-2"><Loader2 className="w-3 h-3 animate-spin" /> Carregando...</div> : models.length > 0 ? (
        <div className="space-y-2">{models.map(model => <OptionPriceModelRow key={model.id} model={model} onChanged={refresh} />)}</div>
      ) : <p className="text-xs text-gray-500">Nenhuma categoria cadastrada. Sem categorias, o preço base da opção continua funcionando normalmente.</p>}
      <div className="rounded-lg border border-dashed border-cyan-500/30 p-3">
        <p className="text-[11px] font-bold text-cyan-300 mb-2">+ Adicionar categoria de preço</p>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
          <input value={newLabel} onChange={e => setNewLabel(e.target.value)} placeholder="Ex: SÓ PARA BLOCO" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
          <input value={newOriginalPrice} onChange={e => setNewOriginalPrice(e.target.value)} placeholder="Principal: 150,00" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
          <input value={newPrice} onChange={e => setNewPrice(e.target.value)} placeholder="Promocional: 100,00" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
          <input type="datetime-local" value={newPromoEndsAt} onChange={e => setNewPromoEndsAt(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
        </div>
        <div className="mt-2 rounded-lg border border-amber-400/20 bg-amber-500/5 p-2 space-y-2">
          <p className="text-[10px] font-black text-amber-300">VIP DO NOVO MODELO / CATEGORIA</p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
            <select value={newVipAccessMode} onChange={e => setNewVipAccessMode(e.target.value as any)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}><option value="all">Todos os clientes</option><option value="benefit">VIP com benefício</option><option value="vip_only">Somente VIP</option></select>
            <select disabled={newVipAccessMode === 'all'} value={newVipDiscountType} onChange={e => setNewVipDiscountType(e.target.value as any)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}><option value="percentage">Desconto em %</option><option value="fixed">Desconto em R$</option></select>
            <input disabled={newVipAccessMode === 'all'} type="number" min="0" step="0.01" value={newVipDiscountValue} onChange={e => setNewVipDiscountValue(e.target.value)} placeholder="Benefício VIP" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
            <input disabled={newVipAccessMode === 'all' || !newVipHighlight} value={newVipHighlightText} onChange={e => setNewVipHighlightText(e.target.value)} placeholder="Texto: VIP" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
          </div>
          <label className="flex items-center gap-2 text-[10px] text-amber-200"><input type="checkbox" disabled={newVipAccessMode === 'all'} checked={newVipHighlight} onChange={e => setNewVipHighlight(e.target.checked)} /> Destacar como VIP</label>
        </div>
        <Button type="button" className="mt-2 w-full bg-cyan-600 hover:bg-cyan-500 text-white" disabled={createMut.isPending} onClick={() => { const label = newLabel.trim(); const principal = newOriginalPrice.trim(); const promotional = newPrice.trim(); if (!label || (!principal && !promotional)) { toast.error('Informe categoria e pelo menos um valor.'); return; } createMut.mutate({ optionId, label, price: promotional || principal, originalPrice: promotional ? principal : '', promoEndsAt: promotional && newPromoEndsAt ? new Date(newPromoEndsAt).getTime() : null, sortOrder: models.length, isActive: true, vipAccessMode: newVipAccessMode, vipDiscountType: newVipDiscountType, vipDiscountValue: newVipAccessMode === 'all' ? 0 : (parseFloat(newVipDiscountValue) || 0), vipHighlight: newVipAccessMode === 'all' ? false : newVipHighlight, vipHighlightText: newVipAccessMode === 'all' || !newVipHighlight ? null : (newVipHighlightText.trim() || 'VIP') }); }}><Plus className="w-3 h-3 mr-1" /> Adicionar categoria</Button>
      </div>
    </div>
  );
}

// Componente completo para cada opção: documentos dinâmicos + perguntas
// Configuração de fluxo por resposta: metadados no JSON de opções já existente.
// Perguntas cadastradas e seus IDs não são modificados.
export function QuestionFlowEditor({ question: entryQuestion, questions: entryQuestions, save, context, management }: {
  question?: QuestionType;
  context?: {optionId:number;productId:number};
  management?: StudioManagement;
  questions: QuestionType[];
  save: (id: number, options: string|undefined, patch?:{question?:string;isRequired?:number}) => Promise<void>;
}) {
  // A real modal in the browser top layer: no nested indentation, DOM
  // relocation, or changes to the legacy tree, audio editor, or copy controls.
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  const [opened,setOpened] = useState(!management);
  const [selectedId,setSelectedId] = useState<number|null>(entryQuestion?.id??null);
  const [activeResponse,setActiveResponse] = useState<{questionId:number;index:number}|null>(null);
  const [search,setSearch] = useState("");
  const [showSavedMessages,setShowSavedMessages] = useState(false);
  const [collapsed,setCollapsed] = useState<Set<number>>(()=>new Set());
  const [mobilePane,setMobilePane] = useState<"questions"|"rules"|"preview">("rules");
  // Presentation only: one area at a time is the default for the unified ADM.
  // The original desktop workspace remains available as an optional view.
  const [fullView,setFullView] = useState(false);
  const showFull = !management || fullView;
  const workspaceRef = useRef<HTMLDivElement>(null);
  const pendingMessageFocus = useRef<{questionId:number;index:number}|null>(null);
  useEffect(()=>{if(!showFull&&workspaceRef.current)workspaceRef.current.scrollTop=0;},[mobilePane,selectedId,showFull]);
  const [tools,setTools] = useState<typeof import("@/lib/conditionalQuestionFlow")|null>(null);
  const [vehicleKind,setVehicleKind] = useState<((label:string)=>string|null|undefined)>(()=>()=>null);
  const [loadError,setLoadError] = useState(false);
  const [draft,setDraft] = useState<{id:number;signature:string;rows:import("@/lib/conditionalQuestionFlow").StudioOption[];patch?:{question?:string;isRequired?:number}}|null>(null);
  const [busy,setBusy] = useState(false);
  const busyRef = useRef(false);
  const [notice,setNotice] = useState("");
  const [answers,setAnswers] = useState<Record<number,string>>({});
  const [answerText,setAnswerText] = useState("");
  const [creating,setCreating] = useState<{parentId:number|null;trigger:string;question:string;type:"text"|"select"|"textarea";options:string;required:boolean}|null>(null);
  const optionId = context?.optionId??entryQuestion?.optionId;
  const locked = busy || !!management?.pending;
  const validOption = Number.isSafeInteger(optionId) && Number(optionId)>0;
  const utils = trpc.useUtils();
  const query = trpc.productQuestions.listByOption.useQuery({optionId:Number(optionId)||0},{enabled:opened&&validOption,staleTime:0,refetchOnMount:"always",refetchOnWindowFocus:false});
  const createMutation = trpc.productQuestions.create.useMutation();
  const blockingSettings=trpc.settings.getAll.useQuery(undefined,{enabled:opened&&!!management,staleTime:0,refetchOnWindowFocus:false});
  const questions = (query.data || entryQuestions) as QuestionType[];
  const question = questions.find(q=>q.id===selectedId) || null;
  const ready = validOption && query.isSuccess && !query.isError && !query.isFetching && !!tools;
  useEffect(()=>{
    let current=true;
    // Load the actual resolver and catalog only for the visual workspace.
    Promise.all([import("@/lib/conditionalQuestionFlow"),import("@shared/vehicleCatalog")])
      .then(([engine,catalog])=>{if(current){setTools(engine);setVehicleKind(()=>catalog.getVehicleQuestionKind);}})
      .catch(()=>{if(current)setLoadError(true);});
    return ()=>{current=false;};
  },[]);
  useEffect(()=>{
    const dialog=dialogRef.current;
    if(!dialog)return;
    if(opened&&!dialog.open)dialog.showModal();
    else if(!opened&&dialog.open)dialog.close();
  },[opened]);
  const control="min-h-11 w-full min-w-0 rounded-xl border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50";
  const button="min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50";
  const primary="min-h-11 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-violet-300 disabled:opacity-50";
  const actionNames:Record<string,string>={continue:"Continuar normalmente",jump:"Pular para pergunta",finish:"Encerrar questionário",finish_after:"Encerrar após uma pergunta específica",message:"Encerrar com mensagem"};
  const parsed=question&&tools?tools.studioOptions(question):{rows:[],valid:false};
  const rows=draft&&question&&draft.id===question.id?draft.rows:parsed.rows;
  const signature=tools?.studioSignature(questions)||"";
  const stale=!!draft&&draft.signature!==signature;
  useEffect(()=>{if(management&&opened&&ready&&!draft&&!creating&&!management.active&&!questions.some(q=>q.id===selectedId))setSelectedId(questions[0]?.id??null);},[opened,ready,signature,selectedId,management?.active]);
  const duplicateAnswers=!!tools&&new Set(rows.map(r=>tools.normalizeFlowValue(r.label))).size!==rows.length;
  const selectedEndpoint=(row:typeof rows[number])=>question?resolveFinishAfterTarget(questions,question.id,row.label,row):null;
  const issueFor=(row:typeof rows[number])=>tools&&question?tools.studioRuleIssue(questions,question,row):null;
  const draftText=draft?.patch?.question??question?.question??"";
  const draftRequired=draft?.patch?.isRequired??question?.isRequired??1;
  const rowsChanged=JSON.stringify(rows)!==JSON.stringify(parsed.rows);
  const rowChanged=(row:typeof rows[number])=>!parsed.rows.some(saved=>JSON.stringify(saved)===JSON.stringify(row));
  const structuralChange=!!management&&!!question&&!!draft&&(draftText!==question.question||JSON.stringify(rows.map(r=>r.label))!==JSON.stringify(parsed.rows.map(r=>r.label)));
  const external=tools&&blockingSettings.isSuccess&&!blockingSettings.isError?tools.studioBlockingReferences((blockingSettings.data as Record<string,string>|undefined)?.question_blocking_manifest_rules_v1):null;
  const projected=question&&draft?questions.map(q=>q.id===question.id?{...q,...draft.patch,options:rowsChanged?JSON.stringify(rows):q.options}:q):questions;
  const structuralIssues=tools&&question&&structuralChange?tools.studioStructuralEditIssues(questions,projected,question.id,external):[];
  const invalidLabels=question?.fieldType==="select"&&(rows.length<2||rows.some(r=>!r.label.trim()||r.label.length>256||r.label!==r.label.trim()));
  const invalidText=!!management&&(!draftText.trim()||draftText.length>256);
  const editingOptions=!management||rowsChanged;
  const hasChanges=!!draft&&!!question&&(editingOptions||draftText!==question.question||draftRequired!==question.isRequired);
  const canSave=!management?.pending&&ready&&!!question&&hasChanges&&!stale&&!invalidText&&!structuralIssues.length&&(!editingOptions||(!duplicateAnswers&&parsed.valid&&!invalidLabels&&!rows.some(row=>rowChanged(row)&&!!issueFor(row))))&&!busy;

  const graph=tools?.studioOrderedTree(questions)||questions;
  const position=new Map(graph.map((q,i)=>[q.id,i+1]));
  const titleFor=(q:QuestionType)=>"P"+(position.get(q.id)||"?")+" · "+q.question;
  const messageText=(row:typeof rows[number])=>typeof row.flowMessage==="string"?row.flowMessage:"";
  const defaultMessageIndex=rows.findIndex(row=>row.flowAction==="message");
  const activeResponseIndex=activeResponse&&question&&activeResponse.questionId===question.id?Math.min(activeResponse.index,Math.max(0,rows.length-1)):Math.max(0,defaultMessageIndex);
  const savedMessages=tools?graph.flatMap(q=>tools.studioOptions(q).rows.flatMap((row,index)=>
    row.flowAction==="message"||messageText(row).trim()?[{question:q,index,row}]:[])):[];

  const firstIssueIndex=editingOptions?rows.findIndex(row=>rowChanged(row)&&!!issueFor(row)):-1;
  const describeIssue=(row:typeof rows[number])=>{
    const issue=issueFor(row);
    if(!issue)return null;
    if(row.flowAction==="finish_after")return row.flowTarget||row.flowTargetPath?"A última pergunta não está mais disponível. Escolha outra.":"Escolha a última pergunta antes de salvar.";
    if(row.flowAction==="jump")return row.flowTarget||row.flowTargetPath?"A próxima pergunta não está mais disponível. Escolha outra.":"Escolha a próxima pergunta antes de salvar.";
    return issue;
  };
  const saveReason=stale?"O formulário mudou. Descarte o rascunho e revise.":invalidText?"Informe um enunciado de até 256 caracteres.":editingOptions&&invalidLabels?"Informe pelo menos duas respostas válidas, sem espaços nas extremidades.":structuralIssues.length?structuralIssues[0]:editingOptions&&duplicateAnswers?"Corrija as respostas duplicadas.":editingOptions&&!parsed.valid?"Revise as opções da pergunta.":firstIssueIndex>=0?"Resposta "+rows[firstIssueIndex].label+": "+describeIssue(rows[firstIssueIndex]):!ready?"Consultando o formulário…":null;
  const actionSummary=(row:typeof rows[number])=>{
    const action=row.flowAction||"continue";
    if(action==="continue")return "Continua na ordem do formulário";
    if(action==="finish")return "Vai direto para o cadastro";
    if(action==="message")return messageText(row).trim()?"Mostra a mensagem e vai ao cadastro":"Vai direto para o cadastro";
    if(action==="jump"||action==="finish_after"){
      const id=action==="jump"&&question?tools?.studioSelectedJumpTarget(questions,question,row):selectedEndpoint(row)?.id;
      const destination=questions.find(q=>q.id===id);
      if(!destination)return action==="jump"?"Falta escolher a próxima pergunta":"Falta escolher a última pergunta";
      return action==="jump"?"Próxima: "+titleFor(destination):"Finaliza após "+titleFor(destination)+", se alcançada";
    }
    return "Revise a ação antiga";
  };
  const searching=!!search.trim();
  const navigation=tools?.studioTreeNavigation(graph,collapsed,search);
  const visible=navigation?.visible??graph.filter(q=>!searching||titleFor(q).toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR"))||String(q.id)===search.trim()).map((q,i)=>({question:q,number:position.get(q.id)||i+1,parentId:null,depth:0,childCount:0,detached:false,matched:false,expanded:false}));
  const branchIds=navigation?.nodes.filter(node=>node.childCount>0).map(node=>node.question.id)||[];
  const toggleBranch=(id:number)=>setCollapsed(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next;});
  // Reveal a selected question reached from an audit, a shared destination,
  // or a just-created child. Manual collapse and temporary search stay local.
  useEffect(()=>{
    if(!navigation)return;
    const byId=new Map(navigation.nodes.map(node=>[node.question.id,node]));
    const ancestors:number[]=[];
    let current=selectedId===null?undefined:byId.get(selectedId);
    while(current&&current.parentId!==null){ancestors.push(current.parentId);current=byId.get(current.parentId);}
    setCollapsed(prev=>{
      if(!ancestors.some(id=>prev.has(id)))return prev;
      const next=new Set(prev);ancestors.forEach(id=>next.delete(id));return next;
    });
    if(searching&&!visible.some(node=>node.question.id===selectedId))setSearch("");
  },[selectedId,signature,tools]);
  const audit=tools?.studioAudit(questions)||[];
  const savedRules=tools?.extractFlowRules(questions)||[];
  const incomingCounts=new Map<number,number>();
  for(const rule of savedRules)if(rule.targetQuestionId!=null)incomingCounts.set(rule.targetQuestionId,(incomingCounts.get(rule.targetQuestionId)||0)+1);
  const previewQuestions=projected;
  const preview=tools?.studioPreview(previewQuestions,answers,vehicleKind);
  const incoming=question?savedRules.filter(r=>r.targetQuestionId===question.id):[];
  const clearPreview=()=>{setAnswers({});setAnswerText("");};
  useEffect(()=>{setAnswers({});setAnswerText("");},[signature]);
  const discard=()=>{setDraft(null);setCreating(null);setNotice("");clearPreview();};
  const closeStudio=()=>{
    if(busyRef.current||management?.pending)return;
    if((draft||creating||management?.active)&&!window.confirm("Descartar as alterações não salvas do construtor?"))return;
    management?.cancel();discard();pendingMessageFocus.current=null;setActiveResponse(null);setShowSavedMessages(false);setOpened(false);
  };
  const selectQuestion=(id:number)=>{
    if(busyRef.current||management?.pending)return false;
    if(id===selectedId&&!management?.active&&!creating){setMobilePane("rules");return true;}
    if((draft||creating||management?.active)&&!window.confirm("Descartar as alterações não salvas desta pergunta?"))return false;
    management?.cancel();discard();setSelectedId(id);setActiveResponse(null);setMobilePane("rules");return true;
  };
  const focusSavedMessage=(id:number,index:number)=>{
    if(draft&&id===selectedId&&structuralChange){setNotice("Salve ou descarte a alteração dos nomes das respostas antes de abrir uma mensagem salva.");return;}
    if(!selectQuestion(id))return;
    pendingMessageFocus.current={questionId:id,index};
    setActiveResponse({questionId:id,index});setShowSavedMessages(false);
  };
  useEffect(()=>{
    const target=pendingMessageFocus.current;
    if(!target||selectedId!==target.questionId||mobilePane!=="rules"||!ready)return;
    const editor=workspaceRef.current?.querySelector(`[data-testid="studio-message-editor-${target.index}"]`);
    if(editor){pendingMessageFocus.current=null;editor.scrollIntoView({block:"nearest"});}
  },[selectedId,activeResponse,mobilePane,ready,showSavedMessages]);
  const openManagement=(action:()=>void)=>{
    if(!ready||busyRef.current||management?.pending)return;
    if((draft||creating||management?.active)&&!window.confirm("Descartar as alterações não salvas antes de continuar?"))return;
    management?.cancel();discard();action();setMobilePane("rules");
  };
  const refreshManagement:StudioRefresh=async(id)=>{
    const fresh=await query.refetch();
    if(!fresh.isSuccess||!fresh.data)throw new Error("Não foi possível conferir as perguntas. Atualize antes de repetir a operação.");
    const latest=fresh.data as QuestionType[];
    setSelectedId(previous=>id!==undefined&&latest.some(q=>q.id===id)?id:latest.some(q=>q.id===previous)?previous:latest[0]?.id??null);
    if(id!==undefined)setSearch("");
    clearPreview();return latest;
  };
  const updateRow=(idx:number,patch:object)=>{
    if(!question||!tools||!ready||busyRef.current||management?.pending||stale||creating)return;
    const updated=rows.map((row,i)=>i===idx?{...row,...patch}:row);
    setDraft({...draft,id:question.id,signature:draft?.signature||signature,rows:updated});
    clearPreview();setNotice("");
  };
  const updateQuestionDraft=(patch:{question?:string;isRequired?:number})=>{
    if(!management||!question||!ready||busyRef.current||management.pending||stale)return;
    setDraft({...draft,id:question.id,signature:draft?.signature||signature,rows,patch:{...draft?.patch,...patch}});
    clearPreview();setNotice("");
  };
  const addAnswer=()=>{
    if(!management||!question||!ready||locked||stale)return;
    setDraft({...draft,id:question.id,signature:draft?.signature||signature,rows:[...rows,{label:""}]});
    setActiveResponse({questionId:question.id,index:rows.length});clearPreview();setNotice("");
  };
  const removeAnswer=(index:number)=>{
    if(!management||!question||!tools||!ready||locked||stale)return;
    const row=rows[index];if(!row)return;
    const dependencies=tools.studioResponseDependencies(questions,question.id,row.label,external);
    if(dependencies.length){setNotice("Não é seguro excluir esta resposta. "+dependencies.join(" "));return;}
    if(rows.length<=2){setNotice("Uma pergunta de seleção precisa de pelo menos duas respostas.");return;}
    if(!window.confirm("Excluir esta resposta e suas configurações da pergunta? A exclusão só será gravada ao salvar."))return;
    setDraft({...draft,id:question.id,signature:draft?.signature||signature,rows:rows.filter((_,i)=>i!==index)});
    setActiveResponse({questionId:question.id,index:Math.max(0,index-1)});clearPreview();setNotice("");
  };
  const changeChildLink=(idx:number,childId:number,remove:boolean)=>{
    if(!tools||!question||!ready||locked||stale||!rows[idx])return;
    const patch=tools.studioResponseChildLinkPatch(projected,question,rows[idx],childId,remove,vehicleKind);
    if(!patch){setNotice("Não foi possível alterar este vínculo. Confira a pergunta e a resposta.");return;}
    updateRow(idx,patch);
    setNotice(remove?"Subpergunta removida somente deste caminho. Salve para aplicar. A pergunta permanece cadastrada.":"Vínculo restaurado neste caminho. Salve para aplicar.");
  };
  const chooseAction=(idx:number,action:string)=>{
    if((rows[idx]?.flowAction||"continue")===action)return;
    // A deliberate change of action must not inherit a previous destination.
    // Preserve the draft's message text and all unrelated option metadata.
    updateRow(idx,{flowAction:action,flowTarget:undefined,flowTargetSourceId:undefined,flowTargetPath:undefined,flowTargetMode:undefined});
  };
  const runSave=async()=>{
    if(!canSave||!question||!tools||!draft||busyRef.current)return;
    busyRef.current=true;setBusy(true);setNotice("");
    let writeStarted=false;
    try{
      const fresh=await query.refetch();
      if(!fresh.isSuccess||!fresh.data)throw new Error("Não foi possível confirmar a versão atual do formulário.");
      const latest=fresh.data as QuestionType[];
      if(tools.studioSignature(latest)!==draft.signature)throw new Error("O formulário foi alterado. Descarte o rascunho e revise a versão atual antes de salvar.");
      if(management&&structuralChange){
        const settings=await blockingSettings.refetch();
        const refs=settings.isSuccess?tools.studioBlockingReferences((settings.data as Record<string,string>|undefined)?.question_blocking_manifest_rules_v1):null;
        // Recheck all dependencies immediately before the explicit write.
        if(refs===null)throw new Error("Não foi possível conferir as regras de bloqueio. Tente novamente.");
        const issues=tools.studioStructuralEditIssues(latest,projected,question.id,refs);
        if(issues.length)throw new Error(issues.join(" "));
      }
      const savedRows=editingOptions?rows.map(row=>{
        // Preserve unrelated answers exactly as saved when editing a link.
        if(!rowChanged(row))return row;
        if(row.flowAction==="jump"&&row.flowTargetMode==="shared_subquestion"){
          const destination=tools.resolveSharedSubquestionTarget(latest,question.id,row);
          if(!destination)throw new Error("Selecione uma subpergunta de destino válida.");
          return {...row,flowTarget:destination.id,flowTargetSourceId:question.id,flowTargetPath:destination.path};
        }
        if(row.flowAction!=="finish_after")return row;
        const destination=resolveFinishAfterTarget(latest,question.id,row.label,row);
        if(!destination)throw new Error("Selecione uma última pergunta válida.");
        return {...row,flowTarget:destination.id,flowTargetSourceId:question.id,flowTargetPath:destination.path};
      }):rows;
      const encoded=editingOptions?JSON.stringify(savedRows):undefined;
      writeStarted=true;
      if(management)await save(question.id,encoded,draft.patch);
      else await save(question.id, JSON.stringify(savedRows));
      const verified=await query.refetch();
      const actual=verified.data?.find(q=>q.id===question.id);
      if(!verified.isSuccess||!actual||actual.options!==(encoded??question.options)||actual.question!==draftText||actual.isRequired!==draftRequired)throw new Error("Não foi possível confirmar o valor gravado. Atualize e confira antes de repetir.");
      setDraft(null);clearPreview();setNotice(management?"Pergunta e respostas salvas e conferidas.":"Fluxos desta pergunta salvos e conferidos.");
      // Refresh the public catalog as well as the exact admin readback.
      void utils.products.listActive.invalidate();
      toast.success("Fluxos salvos");
    }catch(error:any){setNotice((writeStarted?"Confira a gravação antes de tentar novamente. ":"")+(error?.message||"Erro ao salvar."));}
    finally{busyRef.current=false;setBusy(false);}
  };
  const beginCreate=(parentId:number|null,trigger:string)=>{
    if(!ready||busyRef.current||management?.pending)return;
    if(management){openManagement(()=>management.create(parentId,trigger));return;}
    if(draft){setNotice("Salve ou descarte os fluxos em edição antes de criar uma pergunta.");return;}
    if(creating&&!window.confirm("Descartar a nova pergunta que ainda não foi criada?"))return;
    setCreating({parentId,trigger,question:"",type:"text",options:"",required:true});
    setMobilePane("rules");setNotice("");
  };
  const submitCreate=async()=>{
    if(!entryQuestion||!creating||!tools||!ready||busyRef.current||draft||!creating.question.trim())return;
    const labels=creating.options.split(",").map(x=>x.trim()).filter(Boolean);
    if(creating.type==="select"&&(labels.length<2||new Set(labels.map(tools.normalizeFlowValue)).size!==labels.length)){setNotice("Informe pelo menos duas respostas distintas.");return;}
    busyRef.current=true;setBusy(true);setNotice("");
    let writeStarted=false;
    try{
      const fresh=await query.refetch();
      if(!fresh.isSuccess||!fresh.data)throw new Error("Não foi possível consultar o formulário atual.");
      const latest=fresh.data as QuestionType[];
      if(!latest.some(q=>q.id===entryQuestion.id&&q.productId===entryQuestion.productId&&q.optionId===optionId))throw new Error("Opção de origem não confirmada.");
      if(creating.parentId){
        const parent=latest.find(q=>q.id===creating.parentId);
        if(!parent||!tools.studioOptions(parent).rows.some(r=>r.label===creating.trigger))throw new Error("A resposta que ativa este ramo mudou. Selecione o ramo novamente.");
      }
      const sortOrder=Math.max(-1,...latest.map(q=>q.sortOrder))+1;
      writeStarted=true;
      const result=await createMutation.mutateAsync({productId:entryQuestion.productId,optionId:Number(optionId),question:creating.question.trim(),fieldType:creating.type,options:creating.type==="select"?JSON.stringify(labels.map(label=>({label}))):undefined,isRequired:creating.required,sortOrder,parentQuestionId:creating.parentId,triggerOption:creating.parentId?creating.trigger:null,questionPresentation:"text"});
      if(!result.success||!result.question)throw new Error(result.message||"Criação não confirmada.");
      const id=result.question.id;
      const verified=await query.refetch();
      await utils.products.list.invalidate();
      if(!verified.isSuccess||!verified.data?.some(q=>q.id===id&&q.parentQuestionId===creating.parentId))throw new Error("Nova pergunta não confirmada na leitura. Confira antes de repetir.");
      setCreating(null);setSelectedId(id);clearPreview();setNotice("Pergunta criada neste formulário.");toast.success("Pergunta criada");
    }catch(error:any){
      if(writeStarted){setCreating(null);await query.refetch().catch(()=>{});}
      setNotice((writeStarted?"Confira a lista antes de criar novamente. ":"")+(error?.message||"Erro ao criar."));
    }
    finally{busyRef.current=false;setBusy(false);}
  };
  const respond=(value:string)=>{
    if(!preview?.next)return;
    setAnswers(prev=>({...prev,[preview.next!.id]:value}));setAnswerText("");
  };
  const backPreview=()=>{
    const last=preview?.path.filter(q=>Object.prototype.hasOwnProperty.call(answers,q.id)).at(-1);
    if(!last)return;
    setAnswers(prev=>{const next={...prev};delete next[last.id];return next;});setAnswerText("");
  };
  const previewRows=preview?.next&&tools?tools.studioOptions(preview.next).rows:[];
  return <>
    {!opened&&<button type="button" className={management?primary:button} onClick={()=>{setOpened(true);setFullView(false);setMobilePane(management&&questions.length?"questions":"rules");}}>{management?"Gerenciar perguntas":"Abrir construtor visual"}</button>}
    <dialog ref={dialogRef} aria-labelledby={titleId} onCancel={event=>{event.preventDefault();closeStudio();}}
      data-testid="question-studio" className={"fixed inset-0 m-auto flex h-[94dvh] max-h-[900px] w-[96vw] min-w-0 flex-col overflow-hidden rounded-2xl border border-violet-500/30 bg-slate-950 p-0 text-slate-100 shadow-2xl backdrop:bg-black/80 [&:not([open])]:hidden "+(showFull?"max-w-[1440px]":"max-w-[900px]")}>
      <header className="shrink-0 border-b border-slate-800 px-3 py-3 sm:px-5">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-widest text-violet-300">Cards de serviço · formulário atual</p><h2 id={titleId} className="text-lg font-bold sm:text-2xl">{management?"Perguntas do formulário":"Construtor visual de perguntas"}</h2><p className="text-xs text-slate-400">{management?(mobilePane==="questions"&&!showFull?"Escolha uma pergunta para editar ou crie uma nova.":mobilePane==="preview"&&!showFull?"Teste o formulário sem alterar os dados.":"Edite a pergunta e escolha o que acontece após cada resposta."):"Escolha uma pergunta, configure cada resposta e teste o caminho."}</p></div>
          <button type="button" onClick={closeStudio} disabled={locked} className={button} aria-label="Fechar construtor"><X className="mx-auto h-5 w-5"/></button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-300"><span className="rounded-lg bg-slate-800 px-2 py-1">{questions.length} perguntas</span>{showFull&&<><span className="rounded-lg bg-violet-500/15 px-2 py-1 text-violet-200">{savedRules.length} regras de fluxo</span><span className="rounded-lg bg-slate-800 px-2 py-1">{audit.length} avisos de estrutura</span></>}{draft&&<span className="text-amber-300">Rascunho não salvo</span>}{management&&<button type="button" data-testid="studio-view-toggle" aria-pressed={fullView} disabled={locked} onClick={()=>setFullView(v=>!v)} className={button+" ml-auto hidden lg:block"}>{fullView?"Visão simples":"Visão completa"}</button>}</div>
        {management&&savedMessages.length>0&&<button type="button" className={button+" mt-2 w-full sm:w-auto"} disabled={!ready||locked} aria-pressed={showSavedMessages&&mobilePane==="questions"} onClick={()=>{setShowSavedMessages(v=>mobilePane==="questions"?!v:true);setMobilePane("questions");}}>Mensagens salvas ({savedMessages.length})</button>}
        {loadError&&<p role="alert" className="mt-2 text-xs text-rose-300">Não foi possível carregar o simulador. Feche e abra novamente.</p>}
        {!validOption&&<p role="alert" className="mt-2 text-xs text-amber-300">Opção não identificada. Confira o formulário antes de continuar.</p>}
        {query.isError&&<button className={button} type="button" onClick={()=>void query.refetch()}>Falha ao consultar. Tentar novamente</button>}
        <nav aria-label="Áreas do construtor" className={"mt-3 grid grid-cols-3 gap-1 "+(showFull?"lg:hidden":"")}>
          {([["questions",management?"Lista de perguntas":"Perguntas"],["rules",management?"Editar pergunta":"Fluxos"],["preview",management?"Testar formulário":"Simular"]] as const).map(([id,label])=><button key={id} type="button" aria-pressed={mobilePane===id} disabled={locked} onClick={()=>{setShowSavedMessages(false);setMobilePane(id);}} className={button+" break-words !px-2 "+(mobilePane===id?"border-violet-400 bg-violet-500/20":"")}>{label}</button>)}
        </nav>
      </header>
      <div ref={workspaceRef} data-testid="studio-workspace" className={"grid min-h-0 flex-1 min-w-0 overflow-y-auto "+(showFull?"lg:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)_minmax(0,1fr)] lg:overflow-hidden":"grid-cols-1")}>
        <aside data-testid="question-studio-list" className={(mobilePane==="questions"?"block":"hidden")+" min-w-0 space-y-3 p-3 sm:p-4 "+(showFull?"border-slate-800 lg:block lg:overflow-y-auto lg:border-r":"w-full max-w-[840px] mx-auto")}>
          {management&&showSavedMessages?<section aria-label="Mensagens salvas do formulário" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Mensagens salvas</h3><button type="button" className={button} onClick={()=>setShowSavedMessages(false)}>Voltar às perguntas</button></div>
            <p className="text-xs text-slate-300">Escolha o texto que deseja corrigir. Cada mensagem pertence à pergunta e à resposta indicadas abaixo.</p>
            {savedMessages.length===0&&<p className="text-xs text-slate-400">Nenhuma mensagem salva neste formulário.</p>}
            {savedMessages.map(({question:q,index,row})=><button key={q.id+":"+index} type="button" data-testid={"studio-saved-message-"+q.id+"-"+index} disabled={locked||!ready} onClick={()=>focusSavedMessage(q.id,index)} className="block w-full min-w-0 rounded-xl border border-slate-700 bg-slate-900 p-3 text-left">
              <span className="block break-words text-xs font-semibold text-violet-300">{titleFor(q)} · Resposta: {row.label}</span>
              <span className="mt-1 block whitespace-pre-wrap break-words text-sm">{messageText(row).trim()||"Sem texto"}</span>
              <span className="mt-2 block text-xs text-cyan-300">{row.flowAction==="message"?"Exibida ao encerrar por esta resposta":"Texto guardado · não exibido"} · Editar mensagem</span>
            </button>)}
          </section>:<>
          <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold">Perguntas</h3><button type="button" disabled={!ready||locked} className={button} onClick={()=>beginCreate(null,"")}><Plus className="mr-1 inline h-4 w-4"/>{management?"Nova pergunta":"Nova"}</button></div>
          {management&&!management.active&&management.global(openManagement,ready&&!locked)}
          <input className={control} aria-label="Buscar pergunta" placeholder="Buscar por texto ou P…" value={search} onChange={e=>setSearch(e.target.value)}/>
          <div className="grid grid-cols-2 gap-1">
            <button type="button" className={button+" !px-2"} disabled={!branchIds.length||searching} onClick={()=>setCollapsed(new Set<number>())}>Expandir todos</button>
            <button type="button" className={button+" !px-2"} disabled={!branchIds.length||searching} onClick={()=>setCollapsed(new Set(branchIds))}>Recolher todos</button>
          </div>
          {searching&&<p role="status" className="text-xs text-slate-400">{navigation?.matchedCount??visible.length} resultado(s). A busca mostra também o caminho até cada resultado.</p>}
          <ul aria-label="Árvore de perguntas" className="space-y-1">
            {visible.map(node=>{
              const q=node.question, count=incomingCounts.get(q.id)||0;
              return <li key={q.id} className="flex min-w-0 items-start gap-1" style={{paddingInlineStart:Math.min(node.depth,3)*6}}>
                {node.childCount>0&&<button type="button" data-testid={"studio-toggle-"+q.id} aria-expanded={node.expanded} aria-label={(node.expanded?"Recolher":"Expandir")+" subperguntas de P"+node.number} disabled={searching} className={button+" min-w-11 shrink-0 !px-2"} onClick={()=>toggleBranch(q.id)}><span aria-hidden="true">{node.expanded?"−":"+"}</span></button>}
                <button type="button" aria-pressed={q.id===selectedId} data-testid={"studio-question-"+q.id} onClick={()=>selectQuestion(q.id)} className={"block min-w-0 flex-1 rounded-xl border p-3 text-left "+(q.id===selectedId?"border-violet-400/70 bg-violet-500/15":"border-slate-800 bg-slate-900/70 hover:border-slate-600")}>
                  <span className="block break-words text-[10px] font-bold text-violet-300">P{node.number} {node.detached?"· Vínculo inconsistente":q.parentQuestionId?"· Ramo de P"+(position.get(q.parentQuestionId)||"?")+" · Nível "+node.depth:"· Principal"}</span>
                  <span className="mt-1 block break-words text-sm font-semibold">{q.question}</span>
                  {q.triggerOption&&<span className="mt-1 block break-words text-[11px] text-cyan-300">Se: {q.triggerOption}</span>}
                  {node.childCount>0&&<span className="mt-1 block text-[11px] text-slate-400">{node.childCount} subpergunta(s) direta(s)</span>}
                  {count>0&&<span className="mt-1 block text-[11px] text-cyan-200">{count} regra(s) de destino</span>}
                </button>
              </li>;
            })}
          </ul>
          {!visible.length&&<p className="text-xs text-slate-400">Nenhuma pergunta encontrada.</p>}
          </>}
        </aside>
        <section aria-label="Regras da pergunta" data-testid="question-studio-rules" className={(mobilePane==="rules"?"block":"hidden")+" min-w-0 space-y-4 p-3 sm:p-4 "+(showFull?"lg:block lg:overflow-y-auto":"w-full max-w-[840px] mx-auto")}>
          {!management&&notice&&<p role="status" className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-3 text-xs text-violet-100">{notice}</p>}
          {management?.active?<fieldset disabled={management.pending} className="min-w-0 border-0 p-0">{management.panel(questions,refreshManagement)}</fieldset>:creating?<section aria-label="Criar pergunta" className="space-y-3 rounded-xl border border-cyan-500/30 bg-slate-900/70 p-3">
            <h3 className="font-bold">{creating.parentId?"Nova pergunta neste ramo":"Nova pergunta principal"}</h3>
            {creating.parentId&&<p className="text-xs text-cyan-300">P{position.get(creating.parentId)} · Se: {creating.trigger}</p>}
            <label className="block space-y-1 text-xs">Pergunta<input aria-label="Texto da nova pergunta" className={control} value={creating.question} onChange={e=>setCreating({...creating,question:e.target.value})}/></label>
            <label className="block space-y-1 text-xs">Tipo de resposta<select aria-label="Tipo da nova pergunta" className={control} value={creating.type} onChange={e=>setCreating({...creating,type:e.target.value as typeof creating.type})}><option value="text">Texto</option><option value="select">Opções</option><option value="textarea">Texto longo</option></select></label>
            {creating.type==="select"&&<label className="block space-y-1 text-xs">Respostas separadas por vírgula<input aria-label="Respostas da nova pergunta" className={control} value={creating.options} placeholder="SIM, NÃO" onChange={e=>setCreating({...creating,options:e.target.value})}/></label>}
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={creating.required} onChange={e=>setCreating({...creating,required:e.target.checked})}/>Resposta obrigatória</label>
            <p className="text-xs text-slate-400">Criação rápida em texto. Para áudio, cores, edição e outras configurações, use o formulário avançado original.</p>
            <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={()=>setCreating(null)}>Cancelar</button><button type="button" className={primary} disabled={busy||!ready||!creating.question.trim()} onClick={()=>void submitCreate()}>Criar pergunta</button></div>
          </section>:question?<>
            <section className="rounded-xl bg-slate-900/80 p-3">
              <p className="text-xs font-semibold text-violet-300">{management?`Pergunta ${position.get(question.id)??"?"} de ${questions.length}`:`P${position.get(question.id)}`} · {question.parentQuestionId?"Subpergunta":"Pergunta principal"}</p>
              {management&&question.parentQuestionId&&<p className="mt-1 break-words text-xs text-slate-400">Vinculada a: {questions.find(q=>q.id===question.parentQuestionId)?.question||"pergunta não encontrada"}</p>}
              <h3 className="mt-1 break-words text-lg font-bold">{question.question}</h3>
              <p className="mt-2 text-xs text-slate-400">{question.isRequired===1?"Obrigatória":"Opcional"} · {question.fieldType==="select"?(management?"Resposta por opções":"Seleção"):question.fieldType==="audio"?"Áudio":"Texto"}{question.triggerOption?" · Se "+question.triggerOption:""}</p>
              {management&&<div className="mt-3 space-y-3 rounded-xl border border-slate-700 p-3">
                <label className="block space-y-1 text-sm font-semibold">Texto da pergunta<textarea rows={2} aria-label="Texto da pergunta (edição direta)" className={control} value={draftText} disabled={!ready||locked||stale} onChange={e=>updateQuestionDraft({question:e.target.value})}/></label>
                <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" aria-label="Resposta obrigatória (edição direta)" checked={draftRequired===1} disabled={!ready||locked||stale} onChange={e=>updateQuestionDraft({isRequired:e.target.checked?1:0})}/> Resposta obrigatória</label>
              </div>}
              {management&&management.actions(question,questions,openManagement,refreshManagement,ready&&!locked)}
              {incoming.length>0&&<div className="mt-3 space-y-1 border-t border-slate-700 pt-2"><p className="text-xs font-semibold text-cyan-300">Esta pergunta é destino de {incoming.length} regra(s)</p>{incoming.map((r,i)=><button key={i} type="button" className="block w-full break-words text-left text-xs text-cyan-200 underline" onClick={()=>selectQuestion(r.questionId)}>P{position.get(r.questionId)} · {r.answer} · {actionNames[r.action]}</button>)}</div>}
            </section>
            {question.fieldType!=="select"?<p className="rounded-xl bg-slate-900 p-3 text-sm text-slate-300">Esta pergunta recebe uma resposta livre. As regras por resposta são configuradas nas perguntas de seleção.</p>:!parsed.valid?<p role="alert" className="text-sm text-amber-300">Opções inválidas. {management?"Clique em Editar pergunta para revisar.":"Revise a pergunta no formulário avançado."}</p>:<>
              <div><h3 className={management?"text-base font-bold":"text-sm font-bold"}>{management?"Escolha uma resposta para configurar":`Caminhos por resposta (${rows.length})`}</h3><p className="mt-1 text-xs text-slate-400">{management?"Você pode continuar as perguntas ou finalizar e ir ao cadastro.": "Cada resposta pode ter um destino diferente. Reutilize uma pergunta ou subpergunta posterior sem duplicá-la."}</p></div>
              {management&&<p className="text-xs text-slate-400">Toque em uma resposta para editar seu nome, mensagem e caminho. Salve tudo no rodapé.</p>}
              {duplicateAnswers&&<p role="alert" className="text-xs text-amber-300">Há respostas duplicadas. {management?"Corrija as opções em Editar pergunta antes de salvar.":"Corrija as opções no editor avançado antes de salvar."}</p>}
              <div className={"grid min-w-0 gap-3 "+(showFull?"xl:grid-cols-2":"grid-cols-1")}>
                {rows.map((row,i)=>{
                  const links=tools?.studioResponseChildLinks(projected,question,row,vehicleKind)??{active:[],removed:[],shared:null};
                  const children=links.shared&&!links.active.some(q=>q.id===links.shared?.id)?[...links.active,links.shared]:links.active;
                  const endpoint=selectedEndpoint(row);
                  const action=row.flowAction||"continue";
                  const knownAction=!!actionNames[action];
                  const expanded=!management||showFull||activeResponseIndex===i;
                  const answerIssue=management?describeIssue(row):issueFor(row);
                  return <section key={i} data-testid={"studio-answer-"+i} className="min-w-0 space-y-3 rounded-xl border border-slate-700 bg-slate-900/70 p-3">
                    {management&&!showFull?<button type="button" aria-label={"Configurar resposta "+row.label} aria-expanded={expanded} disabled={locked} onClick={()=>setActiveResponse({questionId:question.id,index:i})} className="flex w-full min-w-0 items-center justify-between gap-2 text-left">
                      <div className="min-w-0 flex-1"><p className="text-[10px] font-bold uppercase tracking-wide text-cyan-300">Resposta</p><h4 className="mt-1 break-words text-base font-bold">{row.label}</h4><p className={"mt-1 break-words text-xs "+(answerIssue?"text-amber-300":"text-slate-300")}>{actionSummary(row)}</p>{row.blocking===true&&<p className="mt-1 text-xs font-semibold text-rose-300">Bloqueio configurado</p>}</div>
                      <span aria-hidden="true" className="shrink-0 text-xs text-violet-300">{expanded?"Em edição":"Editar"}</span>
                    </button>:<div><p className="text-[10px] font-bold uppercase tracking-wide text-cyan-300">Quando responder</p><h4 className="mt-1 break-words text-base font-bold">{row.label}</h4>{row.blocking===true&&<p className="mt-1 text-xs font-semibold text-rose-300">Bloqueia pedido · regra preservada</p>}</div>}
                    {expanded&&<>
                    {management&&<div className="space-y-2">
                      <label className="block space-y-1 text-sm font-semibold">Texto da resposta<input aria-label={"Texto da resposta "+(i+1)} className={control} value={row.label} disabled={!ready||locked||stale} onChange={e=>updateRow(i,{label:e.target.value})}/></label>
                      <button type="button" className={button+" text-rose-300"} disabled={!ready||locked||stale||rows.length<=2} onClick={()=>removeAnswer(i)}>Excluir resposta {i+1}</button>
                      {external?.some(rule=>rule.questionId===question.id&&tools?.normalizeFlowValue(rule.answer).replace(/\s+/g," ")===tools?.normalizeFlowValue(row.label).replace(/\s+/g," "))&&<p className="text-xs text-amber-300">Existe uma regra de bloqueio externa para esta resposta. Gerencie-a em Regras de bloqueio.</p>}
                    </div>}
                    {(row.flowAction==="message"||management&&(messageText(row).trim()||messageText(parsed.rows[i]||{label:row.label}).trim()))&&<div className="space-y-2 rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-3" data-testid={"studio-message-editor-"+i}>
                      <label className="block space-y-1 text-xs font-semibold">{row.flowAction==="message"?"Mensagem ao cliente":"Texto antigo guardado (não exibido)"}<textarea rows={4} aria-label={"Mensagem quando responder "+row.label} className={control} value={messageText(row)} disabled={!ready||locked||stale} onChange={e=>updateRow(i,{flowMessage:e.target.value})}/></label>
                      {management&&<p className="text-xs text-slate-300">{row.flowAction==="message"?"Edite o texto acima e clique em Salvar alterações. A mensagem será mostrada ao concluir por esta resposta.":"Este texto não aparece no fluxo atual. Você pode removê-lo sem mudar o caminho da resposta."}</p>}
                      {management&&<button type="button" className={button+" text-rose-300"} disabled={!ready||locked||stale} onClick={()=>updateRow(i,{flowMessage:undefined,...(row.flowAction==="message"?{flowAction:"finish"}:{})})}>Remover mensagem</button>}
                    </div>}
                    {management?<div className="space-y-2 border-t border-slate-700 pt-3">
                      <label className="block space-y-1 text-sm font-semibold">O que acontece após esta resposta?
                        <select aria-label={"Ação quando responder "+row.label} className={control} value={action} disabled={!ready||locked||stale} onChange={e=>chooseAction(i,e.target.value)}>
                          <option value="continue">Continuar na ordem do formulário</option>
                          <option value="jump">Ir para pergunta ou subpergunta existente</option>
                          <option value="finish_after">Finalizar depois de outra pergunta</option>
                          <option value="finish">Finalizar e ir ao cadastro</option>
                          <option value="message">Finalizar mostrando mensagem</option>
                          {!knownAction&&<option value={action}>Ação antiga — revisar</option>}
                        </select>
                      </label>
                    </div> : <>
                    <label className="block space-y-1 text-xs">O que acontece depois?
                      <select aria-label={"Ação quando responder "+row.label} className={control} value={row.flowAction||"continue"} disabled={!ready||locked||stale} onChange={e=>updateRow(i,{flowAction:e.target.value,...(e.target.value==="finish_after"||row.flowAction==="finish_after"||row.flowTargetMode==="shared_subquestion"?{flowTarget:undefined,flowTargetSourceId:undefined,flowTargetPath:undefined,flowTargetMode:undefined}:{})})}>
                        <option value="continue">{management?"Seguir a ordem do formulário":"Continuar normalmente"}</option><option value="jump">{management?"Ir para uma pergunta existente":"Pular para pergunta"}</option><option value="finish">Encerrar questionário</option><option value="finish_after">Encerrar após uma pergunta específica</option><option value="message">Encerrar com mensagem</option>
                        {row.flowAction&&!actionNames[row.flowAction]&&<option value={row.flowAction}>Ação antiga desconhecida</option>}
                      </select>
                    </label></>}
                    {row.flowAction==="jump"&&<label className="block space-y-1 text-xs">{management?"Próxima pergunta":"Reutilizar pergunta ou subpergunta"}<select aria-label={"Destino quando responder "+row.label} className={control} value={tools?.studioSelectedJumpTarget(questions,question,row)||""} disabled={!ready||locked||stale} onChange={e=>{
                      const id=Number(e.target.value),destination=tools?.getSharedSubquestionTargets(questions,question.id).find(t=>t.id===id);
                      const restored=id?tools?.studioResponseChildLinkPatch(projected,question,row,id,false,vehicleKind):null;
                      updateRow(i,{...restored,flowTarget:id||undefined,flowTargetMode:destination?"shared_subquestion":undefined,flowTargetSourceId:destination?question.id:undefined,flowTargetPath:destination?.path});
                    }}><option value="">Escolher destino</option>{tools?.studioJumpTargets(questions,question).map(q=><option key={q.id} value={q.id}>{titleFor(q)}{q.parentQuestionId?" · Subpergunta":""}</option>)}</select>{row.flowTargetMode==="shared_subquestion"&&<span className="block text-[11px] text-cyan-300">Esta resposta também abre a subpergunta escolhida, sem mudar a condição original dela.</span>}</label>}
                    {row.flowAction==="finish_after"&&<label className="block space-y-1 text-xs">{management?"Depois de responder qual pergunta?":"Última pergunta"}<select aria-label={"Última pergunta quando responder "+row.label} className={control} value={endpoint?.id||""} disabled={!ready||locked||stale} onChange={e=>{const destination=getFinishAfterTargets(questions, question.id, row.label).find(t=>t.id===Number(e.target.value));updateRow(i,{flowTarget:destination?.id,flowTargetSourceId:question.id,flowTargetPath:destination?.path});}}><option value="">Escolher última pergunta</option>{getFinishAfterTargets(questions, question.id, row.label).map(t=><option key={t.id} value={t.id}>P{position.get(t.id)} · {t.label}</option>)}</select></label>}

                    {answerIssue&&<p role="status" className="text-xs text-amber-300">{answerIssue}</p>}
                    {row.flowAction==="finish_after"&&<p className="text-[11px] text-slate-400">{management?"O cliente responde essa pergunta e vai ao cadastro. Se o caminho não chegar nela, continua normalmente.":"Encerra quando a última pergunta for alcançada e concluída. Caso não seja alcançada, segue normalmente."}</p>}
                    {management&&action==="message"&&!messageText(row).trim()&&<p className="text-xs text-slate-400">Sem texto, o cliente vai diretamente ao cadastro.</p>}
                    {management&&<p data-testid={"studio-action-summary-"+i} className="rounded-lg border border-slate-700 bg-slate-950/60 p-2 text-xs text-slate-200"><span className="font-semibold">Resultado desta regra: </span>{actionSummary(row)}</p>}
                    <div className="space-y-2 border-t border-slate-700 pt-2">
                      <p className="text-xs font-semibold text-slate-300">{management?"Perguntas deste caminho":"Subperguntas vinculadas"} ({children.length})</p>
                      <p className="text-xs text-slate-400">Remova somente o vínculo com a resposta {row.label}. A pergunta e os outros caminhos permanecem cadastrados.</p>
                      {children.map(child=><div key={child.id} data-testid={"studio-child-link-"+child.id} className="min-w-0 space-y-1 rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-2">
                        <button type="button" onClick={()=>selectQuestion(child.id)} className="block w-full break-words text-left text-xs font-semibold text-cyan-200">↳ {titleFor(child)}{links.shared?.id===child.id?" · destino compartilhado":!child.triggerOption?" · vínculo geral":""}</button>
                        <button type="button" aria-label={"Remover "+child.question+" da resposta "+row.label} className={button+" w-full break-words text-rose-300"} disabled={!ready||locked||stale} onClick={()=>changeChildLink(i,child.id,true)}>Remover deste caminho</button>
                      </div>)}
                      {links.removed.filter(child=>links.shared?.id!==child.id).map(child=><div key={child.id} data-testid={"studio-removed-child-"+child.id} className="min-w-0 space-y-1 rounded-lg border border-slate-700 p-2">
                        <p className="break-words text-xs text-slate-300">{titleFor(child)} · Removida apenas desta resposta</p>
                        <button type="button" aria-label={"Restaurar "+child.question+" na resposta "+row.label} className={button+" w-full break-words"} disabled={!ready||locked||stale} onClick={()=>changeChildLink(i,child.id,false)}>Restaurar neste caminho</button>
                      </div>)}
                      <button type="button" className={button+" w-full"} disabled={!ready||locked} onClick={()=>beginCreate(question.id,row.label)}>{management?"+ Adicionar pergunta para esta resposta":"+ Criar pergunta neste ramo"}</button>
                      {action==="continue"&&<p className="text-xs text-cyan-200">Após as subperguntas desta resposta, continua nas perguntas principais restantes, na ordem do formulário.</p>}
                    </div>
                    {children.length>0&&["jump","finish","message"].includes(row.flowAction||"")&&<p className="text-[11px] text-amber-300">A ação pode pular as subperguntas vinculadas. Teste o caminho.</p>}
                    </>}
                  </section>;
                })}
              </div>
              {management&&<button type="button" className={button+" w-full"} disabled={!ready||locked||stale} onClick={addAnswer}>+ Adicionar resposta</button>}
              {!management&&<div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-950 p-3">
                <span className="text-xs text-slate-400">{stale?"Dados alterados; descarte e revise.":draft?"Alterações não salvas":"Configuração atual"}</span>
                <div className="flex flex-wrap gap-2">{draft&&<button type="button" className={button} disabled={busy} onClick={discard}>Descartar</button>}<button type="button" className={primary} disabled={!canSave} onClick={()=>void runSave()}>{busy?"Salvando…":management?"Salvar alterações":"Salvar fluxos"}</button></div>
              </div>}
            </>}
          </>:<div className="space-y-3 rounded-xl border border-slate-800 p-4"><p className="text-sm text-slate-400">{questions.length?"Selecione uma pergunta na lista.":"Este formulário ainda não tem perguntas."}</p>{management&&!questions.length&&<button type="button" className={primary} disabled={!ready||locked} onClick={()=>beginCreate(null,"")}>Criar primeira pergunta</button>}</div>}
        </section>
        <aside data-testid="question-studio-preview" className={(mobilePane==="preview"?"block":"hidden")+" min-w-0 space-y-3 p-3 sm:p-4 "+(showFull?"border-slate-800 lg:block lg:overflow-y-auto lg:border-l":"w-full max-w-[840px] mx-auto")}>
          <div><h3 className="text-sm font-bold">{management?"Teste do formulário":"Simulador do caminho"}</h3><p className="mt-1 text-xs text-slate-400">Do início do formulário, com as regras em edição. Não cria pedido, não envia áudio e não executa bloqueios externos.</p></div>
          {draft&&<p className="text-xs text-amber-300">Prévia do rascunho não salvo.</p>}
          {preview&&<div className="space-y-2">
            {preview.path.map((q,i)=><div key={q.id} className={"rounded-lg border p-2 "+(preview.next?.id===q.id?"border-cyan-500/60 bg-cyan-500/10":"border-slate-800 bg-slate-900")}><p className="text-[10px] font-bold text-slate-400">Etapa {i+1} · P{position.get(q.id)}</p><p className="break-words text-xs font-semibold">{q.question}</p>{Object.prototype.hasOwnProperty.call(answers,q.id)&&<p className="mt-1 break-words text-xs text-emerald-300">{answers[q.id]||"Sem resposta"}</p>}</div>)}
            {preview.status==="answer"&&preview.next&&<div className="space-y-2">
              {vehicleKind(preview.next.question)&&<p className="text-[11px] text-amber-300">Simulação de caminho; catálogo de veículo não reproduzido aqui.</p>}
              {previewRows.length>0?previewRows.map((row,i)=><button key={i} type="button" className={button+" w-full break-words text-left"} onClick={()=>respond(row.label)}>{row.label}</button>):preview.next.fieldType==="audio"?<button type="button" className={button+" w-full"} onClick={()=>respond("Áudio anexado")}>Simular resposta em áudio</button>:<><input aria-label="Resposta de teste" className={control} value={answerText} onChange={e=>setAnswerText(e.target.value)} placeholder="Digite uma resposta de teste"/><button type="button" className={button+" w-full"} disabled={preview.next.isRequired===1&&!answerText.trim()} onClick={()=>respond(answerText)}>Responder</button></>}
            </div>}
            {preview.status!=="answer"&&<div role="status" className={"rounded-xl border p-3 text-sm "+(preview.status==="blocked"?"border-rose-500/40 text-rose-300":"border-emerald-500/40 text-emerald-300")}>{preview.status==="blocked"?"Pedido bloqueado na simulação":"Questionário encerrado na simulação"}{preview.message&&<p className="mt-1 break-words text-xs">{preview.message}</p>}</div>}
            <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={!Object.keys(answers).length} onClick={backPreview}>Voltar resposta</button><button type="button" className={button} onClick={clearPreview}>Reiniciar</button></div>
          </div>}
          <section className="space-y-2 border-t border-slate-800 pt-3"><h3 className="text-sm font-bold">Auditoria da estrutura salva</h3>{audit.length===0?<p className="text-xs text-emerald-300">Nenhum aviso nas verificações estruturais.</p>:audit.map((issue,i)=><button type="button" key={i} onClick={()=>selectQuestion(issue.questionId)} className="block w-full break-words rounded-lg border border-amber-500/25 bg-amber-500/10 p-2 text-left text-xs text-amber-200">P{position.get(issue.questionId)||"?"} · {issue.message}</button>)}</section>
        </aside>
      </div>
      <footer className="shrink-0 border-t border-slate-800 bg-slate-950 px-3 py-2 sm:px-5">
        {management&&notice&&<p role="status" className="mb-2 break-words text-xs text-violet-200">{notice}</p>}
        {management?.feedback&&<p role={management.feedback.kind==="error"?"alert":"status"} className={"mb-2 max-h-28 overflow-y-auto break-words text-xs "+(management.feedback.kind==="error"?"text-amber-200":"text-emerald-300")}>{management.feedback.text}</p>}
        {management&&!management.active&&!creating&&(draft||question)&&<div data-testid="studio-save-bar" className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className={"text-xs font-semibold "+(draft?"text-amber-300":"text-slate-300")}>{draft?"Alterações não salvas":"Nenhuma alteração pendente"}</p>
            {draft&&saveReason&&<p role="status" className="mt-1 break-words text-[11px] text-amber-200">{saveReason}</p>}
            {draft&&firstIssueIndex>=0&&!stale&&<button type="button" disabled={locked} className="mt-1 min-h-8 text-xs font-semibold text-violet-300 underline" onClick={()=>{if(question)setActiveResponse({questionId:question.id,index:firstIssueIndex});setMobilePane("rules");window.requestAnimationFrame(()=>workspaceRef.current?.querySelector(`[data-testid="studio-answer-${firstIssueIndex}"]`)?.scrollIntoView({block:"nearest"}));}}>Revisar pendência</button>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">{draft&&<button type="button" className={button} disabled={locked} onClick={discard}>Descartar</button>}<button type="button" className={primary} disabled={!canSave} onClick={()=>void runSave()}>{busy?"Salvando…":"Salvar alterações"}</button></div>
        </div>}
        {(!management||management.active||!draft&&!question)&&<p className="text-[11px] text-slate-400">{management?"A simulação não cria pedidos. Salve as alterações na ação indicada.":"As regras do cliente permanecem iguais. Feche o construtor para editar áudio, cores, textos, ordenação e demais recursos do formulário avançado."}</p>}
      </footer>
    </dialog>
  </>;
}

type StudioRefresh=(id?:number)=>Promise<QuestionType[]>;
type StudioOpen=(action:()=>void)=>void;
type StudioManagement={
  active:boolean;pending:boolean;feedback:{kind:"error"|"success";text:string}|null;cancel:()=>void;create:(parentId:number|null,trigger:string)=>void;
  global:(open:StudioOpen,enabled:boolean)=>React.ReactNode;
  actions:(question:QuestionType,questions:QuestionType[],open:StudioOpen,refresh:StudioRefresh,enabled:boolean)=>React.ReactNode;
  panel:(questions:QuestionType[],refresh:StudioRefresh)=>React.ReactNode;
};
function normalizeManagerLabel(value:string){return value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLocaleUpperCase("pt-BR");}
function questionLabels(q:QuestionType):string[]{
  if(q.fieldType!=="select"||!q.options)return [];
  try{const parsed=JSON.parse(q.options);if(Array.isArray(parsed))return parsed.map(x=>typeof x==="string"?x:String(x?.label||""));}catch{}
  return q.options.split(",").map(x=>x.trim()).filter(Boolean);
}
function questionHasRules(q:QuestionType){
  try{const rows=JSON.parse(q.options||"[]");return Array.isArray(rows)&&rows.some(row=>row&&typeof row==="object"&&(row.flowAction||row.blocking));}catch{return false;}
}
export function preserveEditedOptions(q:QuestionType,type:string,text:string,questions:QuestionType[]):string|null|undefined{
  if(type!=="select"){
    if(q.fieldType==="select"&&(questions.some(child=>child.parentQuestionId===q.id)||questionHasRules(q)))throw new Error("Revise os caminhos e subperguntas antes de mudar o tipo de resposta.");
    return undefined;
  }
  const previous=questionLabels(q),next=text.split(",").map(x=>x.trim()).filter(Boolean);
  if(q.fieldType==="select"&&text===previous.join(", "))return q.options;
  if(next.length<2||new Set(next.map(normalizeManagerLabel)).size!==next.length)throw new Error("Informe pelo menos duas respostas distintas.");
  if(previous.some(label=>label.includes(",")))throw new Error("Uma resposta contém vírgula. Preserve as opções existentes para não alterar os vínculos.");
  const removed=previous.filter(label=>!next.includes(label));
  let parsed:unknown;try{parsed=JSON.parse(q.options||"");}catch{}
  const rows=Array.isArray(parsed)?parsed:[];
  if(removed.some(label=>questions.some(child=>child.parentQuestionId===q.id&&normalizeManagerLabel(child.triggerOption||"")===normalizeManagerLabel(label))||rows.some(row=>row&&typeof row==="object"&&row.label===label&&(row.flowAction||row.blocking))))throw new Error("Uma resposta removida possui caminhos ou bloqueios. Revise seus vínculos antes de alterar as opções.");
  if(!Array.isArray(parsed))return JSON.stringify(next.map(label=>({label})));
  return JSON.stringify(next.map(label=>{const old=rows.find(row=>(typeof row==="string"?row:row?.label)===label);return old&&typeof old==="object"?old:{label};}));
}
// The original forms now live in the same Studio, rather than a second editor.
export function QuestionFormManager({opt,productId,allProducts}:{
  opt:Pick<OptionType,"id"|"label"|"questions">;productId:number;
  allProducts?:Array<{name:string;options:Array<Pick<OptionType,"id"|"label"|"questions">>}>;
}){
  const utils=trpc.useUtils();
  // Question form state
  const [newQText, setNewQText] = useState("");
  const [newQType, setNewQType] = useState<"text" | "select" | "textarea" | "audio">("text");
  const [newQOptions, setNewQOptions] = useState("");
  const [newQRequired, setNewQRequired] = useState(true);
  const [newQHelpText, setNewQHelpText] = useState("");
  const [newQAudioMin, setNewQAudioMin] = useState("1");
  const [newQAudioMax, setNewQAudioMax] = useState("120");
  const [newQAllowRerecord, setNewQAllowRerecord] = useState(true);
  const [newQAllowFileUpload, setNewQAllowFileUpload] = useState(true);
  const [newQPresentation, setNewQPresentation] = useState<'text' | 'audio'>('text');
  const [newQShowTextWithAudio, setNewQShowTextWithAudio] = useState(false);
  const [newQPromptAudioFile, setNewQPromptAudioFile] = useState<File | null>(null);
  // Pergunta condicional
  const [newQParentId, setNewQParentId] = useState<number | null>(null);
  const [newQTriggerOption, setNewQTriggerOption] = useState("");
  // Cores por opção: { "Sim": "#22c55e", "Não": "#ef4444" }
  const [optionColors, setOptionColors] = useState<Record<string, string>>({});
  // Opções bloqueantes: { "Não": true } — bloqueia o pedido se selecionada
  const [blockingOptions, setBlockingOptions] = useState<Record<string, boolean>>({});
  const PRESET_COLORS = [
    { label: 'Verde', value: '#22c55e' },
    { label: 'Vermelho', value: '#ef4444' },
    { label: 'Amarelo', value: '#eab308' },
    { label: 'Azul', value: '#3b82f6' },
    { label: 'Roxo', value: '#a855f7' },
    { label: 'Laranja', value: '#f97316' },
    { label: 'Cinza', value: '#6b7280' },
  ];

  const createQMut = trpc.productQuestions.create.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); }
  });
  const uploadQuestionPromptAudioMut = trpc.productQuestions.uploadPromptAudio.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); toast.success('Áudio da pergunta enviado!'); },
    onError: (error) => toast.error(error.message || 'Erro ao enviar o áudio da pergunta.'),
  });
  const removeQuestionPromptAudioMut = trpc.productQuestions.removePromptAudio.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); toast.success('Pergunta em áudio removida.'); },
    onError: (error) => toast.error(error.message || 'Erro ao remover o áudio da pergunta.'),
  });
  const dependencySettings=trpc.settings.getAll.useQuery(undefined,{enabled:false});
  const readBlockingReferences=async()=>{const engine=await import("@/lib/conditionalQuestionFlow");const fresh=await dependencySettings.refetch();return fresh.isSuccess?engine.studioBlockingReferences((fresh.data as Record<string,string>|undefined)?.question_blocking_manifest_rules_v1):null;};
  const deleteQMut = trpc.productQuestions.delete.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); }
  });

  // Edição de pergunta existente
  const [editingQId, setEditingQId] = useState<number | null>(null);
  const [editQText, setEditQText] = useState("");
  const [editQType, setEditQType] = useState<"text" | "select" | "textarea" | "audio">("text");
  const [editQOptions, setEditQOptions] = useState("");
  const [editQRequired, setEditQRequired] = useState(true);
  const [editQHelpText, setEditQHelpText] = useState("");
  const [editQAudioMin, setEditQAudioMin] = useState("1");
  const [editQAudioMax, setEditQAudioMax] = useState("120");
  const [editQAllowRerecord, setEditQAllowRerecord] = useState(true);
  const [editQAllowFileUpload, setEditQAllowFileUpload] = useState(true);
  const [editQPresentation, setEditQPresentation] = useState<'text' | 'audio'>('text');
  const [editQShowTextWithAudio, setEditQShowTextWithAudio] = useState(false);
  const [editQPromptAudioFile, setEditQPromptAudioFile] = useState<File | null>(null);
  const [editQParentId, setEditQParentId] = useState<number | null>(null);
  const [editQTriggerOption, setEditQTriggerOption] = useState("");
  const updateQMut = trpc.productQuestions.update.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); }
  });
  const startEditingQuestion = (question: QuestionType) => {
    setEditingQId(question.id);
    setEditQText(question.question);
    setEditQType(question.fieldType as any);
    setEditQOptions((() => { try { const p = JSON.parse(question.options || '[]'); return Array.isArray(p) ? p.map((o: any) => typeof o === 'string' ? o : o.label).join(', ') : question.options || ''; } catch { return question.options || ''; } })());
    setEditQRequired(question.isRequired === 1);
    setEditQHelpText(question.helpText || '');
    setEditQAudioMin(String(question.audioMinDurationSeconds || 1));
    setEditQAudioMax(String(question.audioMaxDurationSeconds || 120));
    setEditQAllowRerecord(question.allowAudioRerecord !== 0);
    setEditQAllowFileUpload(question.allowAudioFileUpload !== 0);
    setEditQPresentation(question.questionPresentation === 'audio' ? 'audio' : 'text');
    setEditQShowTextWithAudio(question.showQuestionTextWithAudio === 1);
    setEditQPromptAudioFile(null);
    setEditQParentId(question.parentQuestionId);
    setEditQTriggerOption(question.triggerOption || '');
  };
  const reorderQMut = trpc.productQuestions.reorder.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); }
  });

  // Cópia de perguntas de outro produto
  const [showCopyModal, setShowCopyModal] = useState(false);
  const [copyFromOptionId, setCopyFromOptionId] = useState<number | null>(null);
  const copyFromMut = trpc.productQuestions.copyFromOption.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); },
    onError: () => toast.error('Erro ao copiar perguntas'),
  });

  const [newActive,setNewActive]=useState(false);
  const [writing,setWriting]=useState(false);
  const [feedback,setFeedback]=useState<{kind:"error"|"success";text:string}|null>(null);
  const reportError=(text:string)=>{setFeedback({kind:"error",text});toast.error(text);};
  const reportSuccess=(text:string)=>{setFeedback({kind:"success",text});toast.success(text);};
  const writingRef=useRef(false);
  const editBaseline=useRef("");
  const cancel=()=>{setFeedback(null);setEditingQId(null);setNewActive(false);setShowCopyModal(false);setCopyFromOptionId(null);setEditQPromptAudioFile(null);setNewQPromptAudioFile(null);};
  const write=async(operation:()=>Promise<void>)=>{
    if(writingRef.current)return;
    writingRef.current=true;setWriting(true);setFeedback(null);
    try{await operation();}catch(error:any){reportError(error?.message||"Operação não confirmada. Confira antes de repetir.");}
    finally{writingRef.current=false;setWriting(false);}
  };
  const startNew=(parentId:number|null,trigger:string)=>{
    setNewQParentId(parentId);setNewQTriggerOption(trigger);setNewQText("");setNewQType("text");setNewQOptions("");setNewQRequired(true);
    setNewQPresentation("text");setNewQShowTextWithAudio(false);setNewQPromptAudioFile(null);setNewQHelpText("");setNewQAudioMin("1");setNewQAudioMax("120");setNewQAllowRerecord(true);setNewQAllowFileUpload(true);setOptionColors({});setBlockingOptions({});setNewActive(true);
  };
  const active=editingQId!==null||newActive||showCopyModal;
  const actionClass="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-100 disabled:opacity-50";
  const management:StudioManagement={
    active,pending:writing,feedback,cancel,create:startNew,
    global:(open,enabled)=>allProducts?.some(p=>p.options.some(o=>o.id!==opt.id))?<button type="button" className={actionClass+" w-full"} disabled={!enabled} onClick={()=>open(()=>setShowCopyModal(true))}>Copiar perguntas de outro produto</button>:null,
    actions:(q,questions,open,refresh,enabled)=><div data-testid="studio-question-actions" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <button type="button" disabled={!enabled} className={actionClass+" min-w-0 whitespace-normal break-words"} onClick={()=>open(()=>{editBaseline.current=JSON.stringify(q);startEditingQuestion(q);})}>Configurações avançadas</button>
      <button type="button" disabled={!enabled} className={actionClass+" min-w-0 whitespace-normal break-words text-red-300"} onClick={()=>open(()=>void write(async()=>{
            const latest=await refresh();if(!latest.some(item=>item.id===q.id))throw new Error("Pergunta não encontrada.");
            const engine=await import("@/lib/conditionalQuestionFlow");
            const external=await readBlockingReferences();
            const issues=engine.studioDeleteIssues(latest,q.id,external);
            if(issues.length)throw new Error("Exclusão protegida. "+issues.join(" "));
            if(!window.confirm("Excluir a pergunta «"+q.question+"» e suas configurações próprias de respostas, mensagens e áudio? Esta ação não pode ser desfeita pelo editor."))return;
            const result=await deleteQMut.mutateAsync({id:q.id});if(!result.success)throw new Error("Exclusão não confirmada.");
            const confirmed=await refresh();if(confirmed.some(item=>item.id===q.id))throw new Error("Confira a exclusão antes de repetir.");
            reportSuccess("Pergunta excluída e conferida.");
          }))}>Excluir pergunta</button>
      {/* A different question must not inherit the previous question's open menu. */}
      <details key={q.id} data-testid="studio-more-actions" className="col-span-full min-w-0">
        <summary className="cursor-pointer rounded-lg border border-slate-700 px-3 py-3 text-xs">Mais ações</summary>
        <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
          <button type="button" disabled={!enabled} className={actionClass+" min-w-0 whitespace-normal break-words"} onClick={()=>open(()=>{startNew(null,"");setNewQText(q.question);setNewQType(q.fieldType as typeof newQType);setNewQOptions(questionLabels(q).join(", "));setNewQRequired(q.isRequired===1);})}>Copiar para nova pergunta</button>
          {!q.parentQuestionId&&(["up","down"] as const).map(dir=><button key={dir} type="button" disabled={!enabled||(dir==="up"?questions.find(item=>!item.parentQuestionId)?.id===q.id:questions.filter(item=>!item.parentQuestionId).at(-1)?.id===q.id)} className={actionClass+" min-w-0 whitespace-normal break-words"} onClick={()=>open(()=>void write(async()=>{
            // Move between adjacent principal questions, not into an invisible
            // position occupied by a child. Preserve the children's relative order.
            const before=await refresh();
            const latest=[...before];
            const roots=latest.filter(item=>!item.parentQuestionId);
            const rootIndex=roots.findIndex(item=>item.id===q.id);
            const neighbor=rootIndex<0?undefined:roots[rootIndex+(dir==="up"?-1:1)];
            if(!neighbor)throw new Error("Posição alterada. Revise a lista.");
            const index=latest.findIndex(item=>item.id===q.id),other=latest.findIndex(item=>item.id===neighbor.id);
            [latest[index],latest[other]]=[latest[other],latest[index]];
            const items=latest.map((item,i)=>({id:item.id,sortOrder:i+1}));
            const engine=await import("@/lib/conditionalQuestionFlow");
            const issues=engine.studioNewStructureIssues(before,latest.map((item,i)=>({...item,sortOrder:i+1})));
            if(issues.length)throw new Error("A movimentação quebraria vínculos: "+issues.join(" "));
            const result=await reorderQMut.mutateAsync({items});if(!result.success)throw new Error("Ordenação não confirmada.");
            const confirmed=await refresh(q.id);if(items.some(item=>!confirmed.some(v=>v.id===item.id&&v.sortOrder===item.sortOrder)))throw new Error("Confira a ordenação antes de repetir.");
            reportSuccess("Ordem atualizada e conferida.");
          }))}>{dir==="up"?"Mover para cima":"Mover para baixo"}</button>)}

        </div>
      </details>
    </div>,
    panel:(questions,refresh)=>{
      if(showCopyModal)return (
                <div data-testid="studio-managed-copy" className="min-w-0 bg-gray-900 border border-cyan-500/40 rounded-xl p-4 w-full space-y-4">
                  <h3 className="text-sm font-bold text-cyan-400">📋 Copiar perguntas de outro produto</h3>
                  <p className="text-xs text-gray-400">Selecione a opção de origem. As perguntas atuais de <strong className="text-white">{opt.label}</strong> serão substituídas.</p>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {allProducts?.flatMap(prod =>
                      prod.options
                        .filter(o => o.id !== opt.id)
                        .map(o => (
                          <button
                            key={o.id}
                            type="button"
                            onClick={() => setCopyFromOptionId(o.id)}
                            className={`w-full text-left px-3 py-2 rounded-lg border text-xs transition-colors ${
                              copyFromOptionId === o.id
                                ? 'bg-cyan-600/30 border-cyan-500 text-cyan-300'
                                : 'bg-black/30 border-white/10 text-gray-300 hover:border-cyan-500/50'
                            }`}
                          >
                            <span className="text-gray-500 text-[10px]">{prod.name} /</span> {o.label}
                            <span className="ml-2 text-gray-500 text-[10px]">({o.questions?.length || 0} perguntas)</span>
                          </button>
                        ))
                    )}
                  </div>
                  <div className="flex gap-2 justify-end">
                    <button type="button" onClick={cancel} disabled={writing} className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded text-xs">Cancelar</button>
                    <button
                      type="button"
                      disabled={!copyFromOptionId || writing || copyFromMut.isPending}
                      onClick={() => void write(async()=>{
                        if (!copyFromOptionId) return;
                        const latest=await refresh();
                        const source=copyFromOptionId;
                        const engine=await import("@/lib/conditionalQuestionFlow");
                        const sourceRows=await utils.productQuestions.listByOption.fetch({optionId:source},{staleTime:0});
                        const settings=await dependencySettings.refetch();
                        if(!settings.isSuccess)throw new Error("Não foi possível conferir as regras de bloqueio.");
                        const raw=(settings.data as Record<string,string>|undefined)?.question_blocking_manifest_rules_v1??"";
                        const plan=engine.planStudioCopy(sourceRows as QuestionType[],latest,raw);
                        if (!window.confirm(`Substituir TODAS as ${latest.length} perguntas atuais por ${sourceRows.length} da origem? Serão copiadas ${plan.sourceRules.length} regras de bloqueio e substituídas ${plan.replacedRules} regras do destino. A origem permanece intacta.`)) return;
                        const result=await copyFromMut.mutateAsync({fromOptionId:source,toOptionId:opt.id,toProductId:productId,
                          expectedSourceSignature:engine.studioCopySignature(sourceRows as QuestionType[]),
                          expectedDestinationSignature:engine.studioCopySignature(latest),expectedBlockingManifest:raw,confirmReplaceRules:true});
                        if(!result.success)throw new Error("Cópia não confirmada.");
                        await utils.settings.getAll.invalidate();
                        const confirmed=await refresh();
                        if(confirmed.length!==result.count)throw new Error("Confira as perguntas copiadas antes de repetir.");
                        cancel();
                        if(result.audioFailures.length){reportError(`Foram copiadas ${result.count} perguntas e ${result.copiedRules} regras, mas ${result.audioFailures.length} áudio(s) não foram copiados. Revise os áudios; não repita a substituição automaticamente.`);return;}
                        reportSuccess(`${result.count} pergunta(s) copiada(s) e conferida(s). ${result.copiedRules} regra(s) de bloqueio copiada(s).`);
                      })}
                      className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 text-white rounded text-xs font-bold"
                    >
                      {copyFromMut.isPending ? 'Copiando...' : '✓ Copiar Perguntas'}
                    </button>
                  </div>
                </div>
      );
      if(newActive)return (
            <div data-testid="studio-managed-create" className="min-w-0 space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">{newQParentId?"Criar próxima pergunta":"Nova pergunta principal"}</h3><button type="button" disabled={writing} onClick={cancel} className="rounded border border-slate-700 px-3 py-2 text-xs">Cancelar</button></div>
              <div className="flex flex-wrap gap-2 items-end">
                <div className="flex-1">
                  <label className="text-[10px] text-gray-400 block mb-1">Pergunta</label>
                  <input aria-label="Texto da nova pergunta" value={newQText} onChange={e => setNewQText(e.target.value)} placeholder="Ex: Qual cidade você mora?" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                </div>
                <div className="w-24">
                  <label className="text-[10px] text-gray-400 block mb-1">Resposta</label>
                  <select aria-label="Tipo da nova pergunta" value={newQType} onChange={e => setNewQType(e.target.value as any)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}>
                    <option value="text">Texto</option>
                    <option value="select">Seleção</option>
                    <option value="textarea">Área Texto</option>
                    <option value="audio">Áudio</option>
                  </select>
                </div>
                <label className="flex items-center gap-1 text-[10px] cursor-pointer whitespace-nowrap pb-1">
                  <input type="checkbox" checked={newQRequired} onChange={() => setNewQRequired(!newQRequired)} className="accent-purple-500" /> Obrig.
                </label>
                <Button onClick={() => void write(async () => {
                  if (!newQText.trim()||newQText.length>256) { reportError("Informe uma pergunta de até 256 caracteres."); return; }
                  if (newQPresentation === 'audio' && !newQPromptAudioFile) { reportError('Escolha o áudio da pergunta.'); return; }
                  let writeStarted=false;
                  try {
                    const latest=await refresh();
                    if(newQParentId&&!latest.some(q=>q.id===newQParentId&&questionLabels(q).includes(newQTriggerOption)))throw new Error("A resposta de origem mudou. Selecione o ramo novamente.");
                    const labels=newQOptions.split(",").map(x=>x.trim()).filter(Boolean);
                    if(newQType==="select"&&(labels.length<2||new Set(labels.map(normalizeManagerLabel)).size!==labels.length))throw new Error("Informe pelo menos duas respostas distintas.");
                    writeStarted=true;
                    const created = await createQMut.mutateAsync({
                      productId, optionId: opt.id, question: newQText, fieldType: newQType,
                      options: newQType === 'select' ? (() => {
                        const opts = newQOptions.split(',').map(o => o.trim()).filter(Boolean);
                        const hasColors = opts.some(o => optionColors[o]); const hasBlocking = opts.some(o => blockingOptions[o]);
                        return JSON.stringify(opts.map(o => ({ label: o, ...(hasColors?{color:optionColors[o]||null}:{}), ...(hasBlocking?{blocking:!!blockingOptions[o]}:{}) })));
                      })() : undefined,
                      isRequired: newQRequired, sortOrder: Math.max(-1,...latest.map(q=>q.sortOrder))+1, parentQuestionId: newQParentId || null, triggerOption: newQTriggerOption.trim() || null,
                      helpText: newQType === 'audio' ? (newQHelpText.trim() || null) : null,
                      audioMinDurationSeconds: newQType === 'audio' ? Math.max(1, Math.min(300, parseInt(newQAudioMin) || 1)) : undefined,
                      audioMaxDurationSeconds: newQType === 'audio' ? Math.max(1, Math.min(300, parseInt(newQAudioMax) || 120)) : undefined,
                      allowAudioRerecord: newQType === 'audio' ? (newQAllowRerecord ? 1 : 0) : undefined,
                      allowAudioFileUpload: newQType === 'audio' ? (newQAllowFileUpload ? 1 : 0) : undefined,
                      questionPresentation: 'text', showQuestionTextWithAudio: newQPresentation === 'audio' && newQShowTextWithAudio ? 1 : 0,
                    });
                    if (!created.success || !created.question) throw new Error(created.message || 'Não foi possível criar a pergunta.');
                    if (newQPresentation === 'audio' && newQPromptAudioFile) {
                      const payload = await readQuestionPromptAudio(newQPromptAudioFile);
                      await uploadQuestionPromptAudioMut.mutateAsync({ questionId: created.question.id, ...payload });
                    }
                    const confirmed=await refresh(created.question.id);
                    if(!confirmed.some(q=>q.id===created.question.id&&q.parentQuestionId===newQParentId))throw new Error("Criação não confirmada na leitura. Confira antes de repetir.");
                    setNewActive(false);
                    setOptionColors({}); setBlockingOptions({}); setNewQText(''); setNewQOptions(''); setNewQRequired(true); setNewQParentId(null); setNewQTriggerOption(''); setNewQPresentation('text'); setNewQShowTextWithAudio(false); setNewQPromptAudioFile(null); setNewQHelpText(''); setNewQAudioMin('1'); setNewQAudioMax('120'); setNewQAllowRerecord(true); setNewQAllowFileUpload(true);
                    reportSuccess('Pergunta criada e conferida.');
                  } catch (error: any) {
                    if(writeStarted){cancel();await refresh().catch(()=>{});}
                    reportError((writeStarted?"Confira se a pergunta foi criada antes de repetir. ":"")+(error?.message||"Erro ao criar a pergunta."));
                  }
                })} className="bg-purple-600 hover:bg-purple-700 text-white text-xs" size="sm" disabled={writing || createQMut.isPending || uploadQuestionPromptAudioMut.isPending}>
                  <Plus className="w-3 h-3" /> Criar pergunta
                </Button>
              </div>
              {/* Indicador de sub-pergunta ativa */}
              {newQParentId && (
                <div className="flex items-center gap-2 bg-cyan-500/10 border border-cyan-500/30 rounded px-2 py-1">
                  <span className="text-[10px] text-cyan-400">🔗 Sub-pergunta de: <strong>{questions.find(q => q.id === newQParentId)?.question?.slice(0, 30)}...</strong> quando resposta = <strong>{newQTriggerOption || 'qualquer'}</strong></span>
                  <button type="button" disabled={writing} onClick={cancel} className="ml-auto text-[10px] text-red-400 hover:text-red-300">✕ Cancelar</button>
                </div>
              )}
              <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-2 space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div><p className="text-[10px] font-bold text-cyan-300 flex items-center gap-1"><Volume2 className="w-3 h-3" /> Como o cliente recebe a pergunta</p><p className="text-[10px] text-gray-400">A resposta escolhida acima continua independente.</p></div>
                  <select value={newQPresentation} onChange={e => setNewQPresentation(e.target.value as 'text' | 'audio')} style={{ ...whiteInputStyle, width: 'auto', minWidth: '150px', fontSize: '12px', padding: '6px 10px' }}><option value="text">Texto</option><option value="audio">Áudio gravado</option></select>
                </div>
                {newQPresentation === 'audio' && <div className="space-y-2"><label className="flex cursor-pointer items-center justify-center gap-2 rounded border border-dashed border-cyan-400/60 bg-black/20 px-3 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/15"><Upload className="w-3 h-3" /> {newQPromptAudioFile ? newQPromptAudioFile.name : 'Enviar áudio da pergunta'}<input type="file" accept="audio/webm,audio/ogg,audio/mp4,audio/mpeg,.webm,.ogg,.m4a,.mp3" className="hidden" onChange={e => setNewQPromptAudioFile(e.target.files?.[0] || null)} /></label><label className="flex items-center gap-1 text-[10px] text-gray-200"><input type="checkbox" checked={newQShowTextWithAudio} onChange={e => setNewQShowTextWithAudio(e.target.checked)} /> Mostrar também o texto da pergunta ao cliente</label></div>}
              </div>
              {newQType === 'audio' && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2 space-y-2">
                  <p className="text-[10px] font-bold text-sky-300">Configuração da resposta em áudio</p>
                  <input value={newQHelpText} onChange={e => setNewQHelpText(e.target.value)} placeholder="Instrução opcional para o cliente" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                  <div className="grid grid-cols-2 gap-2"><input type="number" min="1" max="300" value={newQAudioMin} onChange={e => setNewQAudioMin(e.target.value)} placeholder="Mín. segundos" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} /><input type="number" min="1" max="300" value={newQAudioMax} onChange={e => setNewQAudioMax(e.target.value)} placeholder="Máx. segundos" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} /></div>
                  <div className="flex flex-wrap gap-3 text-[10px] text-gray-200"><label className="flex items-center gap-1"><input type="checkbox" checked={newQAllowRerecord} onChange={e => setNewQAllowRerecord(e.target.checked)} /> Permitir regravação</label><label className="flex items-center gap-1"><input type="checkbox" checked={newQAllowFileUpload} onChange={e => setNewQAllowFileUpload(e.target.checked)} /> Permitir enviar arquivo</label></div>
                </div>
              )}
              {newQType === 'select' && (
                <div className="space-y-2">
                  <div>
                    <label className="text-[10px] text-gray-400 block mb-1">Opções (separadas por vírgula)</label>
                    <input aria-label="Respostas da nova pergunta" value={newQOptions} onChange={e => { setNewQOptions(e.target.value); setOptionColors({}); }} placeholder="Sim, Não" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                  </div>
                  {newQOptions.trim() && (
                    <div>
                      <label className="text-[10px] text-gray-400 block mb-1">🎨 Cor de cada opção (opcional)</label>
                      <div className="space-y-1.5">
                        {newQOptions.split(',').map(opt => opt.trim()).filter(Boolean).map(opt => (
                          <div key={opt} className="flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] text-white/70 w-20 truncate">{opt}</span>
                            <div className="flex gap-1 flex-wrap">
                              {PRESET_COLORS.map(pc => (
                                <button
                                  key={pc.value}
                                  type="button"
                                  onClick={() => setOptionColors(prev => ({ ...prev, [opt]: pc.value }))}
                                  className="w-5 h-5 rounded-full border-2 transition-all"
                                  style={{ backgroundColor: pc.value, borderColor: optionColors[opt] === pc.value ? '#fff' : 'transparent', transform: optionColors[opt] === pc.value ? 'scale(1.2)' : 'scale(1)' }}
                                  title={pc.label}
                                />
                              ))}
                              <button
                                type="button"
                                onClick={() => setOptionColors(prev => { const n = {...prev}; delete n[opt]; return n; })}
                                className="w-5 h-5 rounded-full border border-gray-600 bg-gray-800 text-gray-400 text-[9px] flex items-center justify-center"
                                title="Sem cor"
                              >✕</button>
                            </div>
                            {optionColors[opt] && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold" style={{ backgroundColor: optionColors[opt] + '33', color: optionColors[opt], border: `1px solid ${optionColors[opt]}66` }}>{opt}</span>
                            )}
                            {/* Checkbox de bloqueio */}
                            <label className="flex items-center gap-1 cursor-pointer ml-auto">
                              <input
                                type="checkbox"
                                checked={!!blockingOptions[opt]}
                                onChange={(e) => setBlockingOptions(prev => ({ ...prev, [opt]: e.target.checked }))}
                                className="w-3.5 h-3.5 accent-red-500"
                              />
                              <span className="text-[10px] text-red-400 font-semibold">Bloquear pedido</span>
                            </label>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
      );
      const q=questions.find(item=>item.id===editingQId);
      if(!q)return <div className="space-y-2"><p role="alert">A pergunta não está mais disponível.</p><button type="button" className={actionClass} disabled={writing} onClick={cancel}>Voltar</button></div>;
      return (
                      <div key={q.id} data-testid="studio-managed-edit" className="min-w-0 bg-black/40 border border-purple-500/40 rounded-lg p-3 space-y-3"><h3 className="font-bold">Editar pergunta</h3>
                        <div className="flex flex-wrap gap-2 items-end">
                          <div className="flex-1">
                            <label className="text-[10px] text-gray-400 block mb-1">Pergunta</label>
                            <input aria-label="Texto da pergunta" value={editQText} onChange={e => setEditQText(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                          </div>
                          <div className="w-24">
                            <label className="text-[10px] text-gray-400 block mb-1">Resposta</label>
                            <select aria-label="Tipo de resposta" value={editQType} onChange={e => setEditQType(e.target.value as any)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}>
                              <option value="text">Texto</option>
                              <option value="select">Seleção</option>
                              <option value="textarea">Área Texto</option>
                              <option value="audio">Áudio</option>
                            </select>
                          </div>
                          <label className="flex items-center gap-1 text-[10px] cursor-pointer whitespace-nowrap pb-1">
                            <input type="checkbox" checked={editQRequired} onChange={() => setEditQRequired(!editQRequired)} className="accent-purple-500" /> Obrig.
                          </label>
                        </div>
                        <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-2 space-y-2">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                              <p className="text-[10px] font-bold text-cyan-300 flex items-center gap-1"><Volume2 className="w-3 h-3" /> Como o cliente recebe a pergunta</p>
                              <p className="text-[10px] text-gray-400">Texto mantém o padrão atual. Áudio toca o enunciado antes da resposta.</p>
                            </div>
                            <select value={editQPresentation} onChange={e => setEditQPresentation(e.target.value as 'text' | 'audio')} style={{ ...whiteInputStyle, width: 'auto', minWidth: '150px', fontSize: '12px', padding: '6px 10px' }}>
                              <option value="text">Texto</option>
                              <option value="audio">Áudio gravado</option>
                            </select>
                          </div>
                          {editQPresentation === 'audio' && (
                            <div className="space-y-2">
                              {q.questionAudioUrl && <audio controls preload="metadata" src={q.questionAudioUrl} className="w-full h-8" />}
                              <label className="flex cursor-pointer items-center justify-center gap-2 rounded border border-dashed border-cyan-400/60 bg-black/20 px-3 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/15">
                                <Upload className="w-3 h-3" /> {editQPromptAudioFile ? editQPromptAudioFile.name : (q.questionAudioUrl ? 'Trocar áudio da pergunta' : 'Enviar áudio da pergunta')}
                                <input type="file" accept="audio/webm,audio/ogg,audio/mp4,audio/mpeg,.webm,.ogg,.m4a,.mp3" className="hidden" onChange={e => setEditQPromptAudioFile(e.target.files?.[0] || null)} />
                              </label>
                              <label className="flex items-center gap-1 text-[10px] text-gray-200"><input type="checkbox" checked={editQShowTextWithAudio} onChange={e => setEditQShowTextWithAudio(e.target.checked)} /> Mostrar também o texto da pergunta ao cliente</label>
                            </div>
                          )}
                        </div>
                        {editQType === 'select' && (
                          <div>
                            <label className="text-[10px] text-gray-400 block mb-1">Opções (separadas por vírgula)</label>
                            <input aria-label="Opções da pergunta" value={editQOptions} onChange={e => setEditQOptions(e.target.value)} placeholder="Sim, Não" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                          </div>
                        )}
                        {editQType === 'audio' && (
                          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2 space-y-2">
                            <p className="text-[10px] font-bold text-sky-300">Configuração da resposta em áudio</p>
                            <input value={editQHelpText} onChange={e => setEditQHelpText(e.target.value)} placeholder="Instrução opcional para o cliente" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                            <div className="grid grid-cols-2 gap-2"><input type="number" min="1" max="300" value={editQAudioMin} onChange={e => setEditQAudioMin(e.target.value)} placeholder="Mín. seg." style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} /><input type="number" min="1" max="300" value={editQAudioMax} onChange={e => setEditQAudioMax(e.target.value)} placeholder="Máx. seg." style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} /></div>
                            <div className="flex gap-3 text-[10px] text-gray-200"><label className="flex items-center gap-1"><input type="checkbox" checked={editQAllowRerecord} onChange={e => setEditQAllowRerecord(e.target.checked)} /> Permitir regravação</label><label className="flex items-center gap-1"><input type="checkbox" checked={editQAllowFileUpload} onChange={e => setEditQAllowFileUpload(e.target.checked)} /> Permitir enviar arquivo</label></div>
                          </div>
                        )}
                        {/* Indicador de condicional na edição (somente leitura) */}
                        {editQParentId && (
                          <div className="flex items-center gap-2 bg-cyan-500/10 border border-cyan-500/30 rounded px-2 py-1">
                            <span className="text-[10px] text-cyan-400">🔗 Sub-pergunta quando resposta = <strong>{editQTriggerOption || 'qualquer'}</strong></span>
                            <button type="button" onClick={() => { setEditQParentId(null); setEditQTriggerOption(''); }} className="ml-auto text-[10px] text-red-400 hover:text-red-300">✕ Remover condição</button>
                          </div>
                        )}
                        <div className="flex gap-2 justify-end">
                          <button type="button" disabled={writing} onClick={cancel} className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded text-xs">Cancelar</button>
                          <button
                            onClick={() => void write(async () => {
                              if (editQPresentation === 'audio' && !q.questionAudioUrl && !editQPromptAudioFile) {
                                reportError('Envie o áudio da pergunta antes de salvar.');
                                return;
                              }
                              let writeStarted=false;
                              try {
                                const latest=await refresh();
                                const live=latest.find(item=>item.id===q.id);
                                if(!live||JSON.stringify(live)!==editBaseline.current)throw new Error("A pergunta mudou. Cancele e abra novamente antes de salvar.");
                                const editedOptions=preserveEditedOptions(live,editQType,editQOptions,latest);
                                const engine=await import("@/lib/conditionalQuestionFlow");
                                const refs=await readBlockingReferences();
                                if(refs===null)throw new Error("Não foi possível conferir as regras de bloqueio.");
                                const projected=latest.map(item=>item.id===q.id?{...item,question:editQText,fieldType:editQType,options:editedOptions===undefined?item.options:editedOptions,parentQuestionId:editQParentId,triggerOption:editQTriggerOption.trim()||null}:item);
                                const issues=engine.studioStructuralEditIssues(latest,projected,q.id,refs);
                                if(issues.length)throw new Error(issues.join(" "));
                                writeStarted=true;
                                const result=await updateQMut.mutateAsync({
                                  id: q.id,
                                  question: editQText,
                                  fieldType: editQType,
                                  options: editedOptions,
                                  isRequired: editQRequired ? 1 : 0,
                                  parentQuestionId: editQParentId || null,
                                  triggerOption: editQTriggerOption.trim() || null,
                                  helpText: editQType === 'audio' ? (editQHelpText.trim() || null) : null,
                                  audioMinDurationSeconds: editQType === 'audio' ? Math.max(1, Math.min(300, parseInt(editQAudioMin) || 1)) : undefined,
                                  audioMaxDurationSeconds: editQType === 'audio' ? Math.max(1, Math.min(300, parseInt(editQAudioMax) || 120)) : undefined,
                                  allowAudioRerecord: editQType === 'audio' ? (editQAllowRerecord ? 1 : 0) : undefined,
                                  allowAudioFileUpload: editQType === 'audio' ? (editQAllowFileUpload ? 1 : 0) : undefined,
                                  questionPresentation: editQPresentation,
                                  showQuestionTextWithAudio: editQPresentation === 'audio' && editQShowTextWithAudio ? 1 : 0,
                                });
                                if(!result.success)throw new Error("Edição não confirmada.");
                                if (editQPromptAudioFile) {
                                  const payload = await readQuestionPromptAudio(editQPromptAudioFile);
                                  await uploadQuestionPromptAudioMut.mutateAsync({ questionId: q.id, ...payload });
                                } else if (editQPresentation === 'text' && q.questionAudioUrl) {
                                  await removeQuestionPromptAudioMut.mutateAsync({ questionId: q.id });
                                }
                                const verified=await refresh(q.id);
                                if(!verified.some(item=>item.id===q.id&&item.question===editQText&&(editedOptions===undefined||item.options===editedOptions)))throw new Error("Não foi possível confirmar a edição. Confira antes de repetir.");
                                setEditQPromptAudioFile(null);
                                setEditingQId(null);
                                reportSuccess('Configurações avançadas salvas e conferidas.');
                              } catch (error: any) {
                                if(writeStarted){cancel();await refresh(q.id).catch(()=>{});}
                                reportError((writeStarted?"Confira a gravação antes de repetir. ":"")+(error?.message||"Erro ao salvar a pergunta."));
                              }
                            })}
                            disabled={!editQText.trim() || writing || updateQMut.isPending}
                            className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded text-xs font-semibold"
                          >
                            {updateQMut.isPending ? 'Salvando...' : 'Salvar'}
                          </button>
                        </div>
                      </div>

      );
    },
  };
  return <section data-testid="unified-question-manager" className="rounded-xl border border-violet-500/30 bg-slate-950/70 p-4 space-y-3">
    <div><h3 className="text-sm font-bold text-violet-300">Perguntas do formulário ({opt.questions.length})</h3><p className="mt-1 text-xs text-slate-400">Crie perguntas, organize os caminhos e teste o formulário no mesmo lugar.</p></div>
    <QuestionFlowEditor question={opt.questions[0]} questions={opt.questions} context={{optionId:opt.id,productId}} management={management} save={async(id,options,patch)=>{const result=await updateQMut.mutateAsync({id,...(options===undefined?{}:{options}),...patch});if(!result.success)throw new Error("Gravação não confirmada.");}}/>
  </section>;
}


function OptionCard({ opt, product, productId, onUpdate, onAutoScheduleChange, onDelete, allProducts, isFirst, isLast, onMoveUp, onMoveDown, saving = false }: {
  opt: OptionType; product: ProductWithRelations; productId: number;
  onUpdate: (data: any) => void; onDelete: () => void;
  onAutoScheduleChange: (enabled: boolean) => Promise<any>;
  allProducts?: ProductWithRelations[];
  isFirst?: boolean; isLast?: boolean;
  onMoveUp?: () => void; onMoveDown?: () => void;
  saving?: boolean;
}) {
  const utils = trpc.useUtils();
  const [expanded, setExpanded] = useState(false);

  // Configurações da opção
  const [label, setLabel] = useState(opt.label);
  const [price, setPrice] = useState(opt.price);
  const [originalPrice, setOriginalPrice] = useState(opt.originalPrice || '');
  const [promoEndsAt, setPromoEndsAt] = useState<string>(
    (opt as any).promoEndsAt ? new Date((opt as any).promoEndsAt).toISOString().slice(0, 16) : ''
  );
  const [docNameMode, setDocNameMode] = useState(opt.docNameMode || 'none');
  const [docCustomName, setDocCustomName] = useState(opt.docCustomName || '');
  const [warranty, setWarranty] = useState((opt as any).warranty || '');
  const [commissionValue, setCommissionValue] = useState(String(Math.round(((opt as any).commissionValue || 0) / 100)));
  const [description, setDescription] = useState((opt as any).description || '');
  const [cardBorderColor, setCardBorderColor] = useState((opt as any).cardBorderColor || '');
  const [cardBgColor, setCardBgColor] = useState((opt as any).cardBgColor || '');
  const [cardTextColor, setCardTextColor] = useState((opt as any).cardTextColor || '');
  const [cardButtonColor, setCardButtonColor] = useState((opt as any).cardButtonColor || '');
  const [cardAccentColor, setCardAccentColor] = useState((opt as any).cardAccentColor || '');
  const [wallpaper, setWallpaper] = useState<StorefrontWallpaperDraft>(() => wallpaperDraft(opt));
  const [wallpaperUploading, setWallpaperUploading] = useState(false);
  const [autoScheduleEnabled, setAutoScheduleEnabled] = useState(Number((opt as any).autoScheduleEnabled || 0) === 1);
  const [autoScheduleSaving, setAutoScheduleSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { setWallpaper(wallpaperDraft(opt)); }, [opt.id, opt.cardBackgroundImageUrl, opt.cardBackgroundOpacity]);

  // Tiers de garantia
  const [newTierType, setNewTierType] = useState('corridas');
  const [newTierValue, setNewTierValue] = useState('');
  const [newTierLabel, setNewTierLabel] = useState('');
  const [newTierPrice, setNewTierPrice] = useState('');
  const [newTierOriginalPrice, setNewTierOriginalPrice] = useState('');

  const [editingTierId, setEditingTierId] = useState<number | null>(null);
  const [editTierType, setEditTierType] = useState('corridas');
  const [editTierValue, setEditTierValue] = useState('');
  const [editTierLabel, setEditTierLabel] = useState('');
  const [editTierPrice, setEditTierPrice] = useState('');
  const [editTierOriginalPrice, setEditTierOriginalPrice] = useState('');

  const createTierMut = trpc.warrantyTiers.create.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); setNewTierValue(''); setNewTierLabel(''); setNewTierPrice(''); setNewTierOriginalPrice(''); toast.success('Tier de garantia adicionado!'); }
  });
  const updateTierMut = trpc.warrantyTiers.update.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); setEditingTierId(null); toast.success('Tier atualizado!'); }
  });
  const deleteTierMut = trpc.warrantyTiers.delete.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); toast.success('Tier removido!'); }
  });

  // Novo documento dinâmico
  const [newDocLabel, setNewDocLabel] = useState("");

  const createDocMut = trpc.optionDocuments.create.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); setNewDocLabel(""); toast.success("Documento adicionado!"); }
  });
  const deleteDocMut = trpc.optionDocuments.delete.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); toast.success("Documento removido!"); }
  });
  const uploadExampleMut = trpc.optionDocuments.uploadExampleImage.useMutation({
    onSuccess: (data) => {
      if (data.success) { utils.products.list.invalidate(); toast.success("Foto exemplo enviada!"); }
      else toast.error(data.message || "Erro ao enviar foto exemplo");
    },
    onError: () => toast.error("Erro ao enviar foto exemplo"),
  });
  const removeExampleMut = trpc.optionDocuments.removeExampleImage.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); toast.success("Foto exemplo removida!"); },
  });
  const [editingDocId, setEditingDocId] = useState<number | null>(null);
  const [editDocLabel, setEditDocLabel] = useState("");
  const [editDocInputSource, setEditDocInputSource] = useState<string>("both");
  const [editDocInstruction, setEditDocInstruction] = useState("");
  const [editDocExampleText, setEditDocExampleText] = useState("");
  const updateDocMut = trpc.optionDocuments.update.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); setEditingDocId(null); toast.success("Documento atualizado!"); }
  });

  const markDirty = () => setDirty(true);

  const handleAutoScheduleToggle = async () => {
    if (autoScheduleSaving) return;
    const next = !autoScheduleEnabled;
    setAutoScheduleSaving(true);
    try {
      const result = await onAutoScheduleChange(next);
      setAutoScheduleEnabled(next);
      if (next) {
        const summary = result?.autoScheduleBackfill;
        if (summary) {
          toast.success(
            `Agendamento automático ativado: ${summary.created || 0} link(s) antigo(s) criado(s), ${summary.existing || 0} já existente(s).`,
          );
        } else {
          toast.success("Agendamento automático ativado e salvo no banco.");
        }
      } else {
        toast.success("Agendamento automático desativado e salvo no banco.");
      }
    } catch (error: any) {
      toast.error(error?.message || "Não foi possível salvar o agendamento automático.");
    } finally {
      setAutoScheduleSaving(false);
    }
  };

  const handleSave = () => {
    if (wallpaperUploading || saving) return;
    const commissionCents = Math.round(parseFloat(commissionValue.replace(',', '.') || '0') * 100);
    onUpdate({
      id: opt.id,
      label,
      price,
      originalPrice,
      promoEndsAt: promoEndsAt ? new Date(promoEndsAt).getTime() : null,
      docNameMode,
      docCustomName: docNameMode === 'custom' ? docCustomName : '',
      warranty,
      commissionValue: isNaN(commissionCents) ? 0 : commissionCents,
      description,
      cardBorderColor: cardBorderColor || null,
      cardBgColor: cardBgColor || null,
      cardTextColor: cardTextColor || null,
      cardButtonColor: cardButtonColor || null,
      cardAccentColor: cardAccentColor || null,
      ...wallpaper,
      // Regras operacionais sao salvas SOMENTE pelo botao dedicado.
    });
    setDirty(false);
  };

  const totalQuestions = opt.questions?.length || 0;
  const totalDocs = opt.documents?.length || 0;

  return (
    <div className="bg-black/30 rounded-lg border border-gray-700/30 overflow-hidden">
      {/* Option header */}
      <div className="px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
        <span className="flex-1 text-sm font-medium truncate">{opt.label}</span>
        <div className="flex items-center gap-2 flex-wrap">
          {opt.originalPrice && opt.originalPrice.trim() !== '' && (
            <span className="text-gray-400 text-xs line-through">{opt.originalPrice}</span>
          )}
          <span className="text-green-400 font-bold text-sm">{opt.price}</span>
          <span className="text-xs text-gray-500">{opt.type}</span>
          {totalDocs > 0 && <span className="text-xs text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded">{totalDocs} docs</span>}
          {totalQuestions > 0 && <span className="text-xs text-purple-400 bg-purple-500/10 px-1.5 py-0.5 rounded">{totalQuestions} perg.</span>}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={onMoveUp} disabled={isFirst || !onMoveUp} className="p-1 text-gray-400 hover:bg-white/10 rounded disabled:opacity-30 disabled:cursor-not-allowed" title="Mover para cima">▲</button>
          <button onClick={onMoveDown} disabled={isLast || !onMoveDown} className="p-1 text-gray-400 hover:bg-white/10 rounded disabled:opacity-30 disabled:cursor-not-allowed" title="Mover para baixo">▼</button>
          <button onClick={onDelete} className="p-1 text-red-400 hover:bg-red-500/20 rounded" title="Deletar opção"><Trash2 className="w-3 h-3" /></button>
          <button onClick={() => setExpanded(!expanded)} className="p-1 text-gray-400 hover:bg-white/10 rounded" title={expanded ? "Recolher" : "Expandir"}>
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Expanded: Config + Docs + Questions */}
      {expanded && (
        <div data-testid="storefront-option-edit-form" className="border-t border-gray-700/20 p-3 space-y-4">
          <ProductManifestEditor storageKey={`option_manifest_${opt.id}`} scopeLabel={`Acao / Opcao: ${opt.label}`} />
          <OptionPriceModelsEditor optionId={opt.id} />

          {/* === CONFIGURAÇÕES GERAIS DA OPÇÃO === */}
          <div className="p-3 bg-black/40 rounded-lg border border-green-500/20 space-y-3">
            <p className="text-xs text-green-400 font-bold flex items-center gap-1"><Settings2 className="w-3 h-3" /> Configurações da Opção</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-gray-400 block mb-1">Nome da Opção</label>
                <input value={label} onChange={e => { setLabel(e.target.value); markDirty(); }} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
              </div>
              <div>
                <label className="text-[10px] text-gray-400 block mb-1">Valor Promocional (destaque)</label>
                <input value={price} onChange={e => { setPrice(e.target.value); markDirty(); }} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} placeholder="Ex: 450,00" />
              </div>
            </div>
            <div>
              <label className="text-[10px] text-orange-400 block mb-1">Valor Original (riscado) — deixe vazio se não houver promoção</label>
              <input value={originalPrice} onChange={e => { setOriginalPrice(e.target.value); markDirty(); }} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: originalPrice ? '#f97316' : '#555' }} placeholder="Ex: 500,00 (opcional)" />
              {originalPrice && originalPrice.trim() !== '' && (
                <p className="text-[10px] text-orange-300 mt-1">Preview: <span className="line-through text-gray-400">{originalPrice}</span> → <span className="text-green-400 font-bold">{price}</span></p>
              )}
            </div>
            {originalPrice && originalPrice.trim() !== '' && (
              <div>
                <label className="text-[10px] text-red-400 block mb-1">⏰ Encerramento da Promoção (opcional) — deixe vazio para sem prazo</label>
                <input
                  type="datetime-local"
                  value={promoEndsAt}
                  onChange={e => { setPromoEndsAt(e.target.value); markDirty(); }}
                  style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: promoEndsAt ? '#ef4444' : '#555' }}
                />
                {promoEndsAt && (
                  <p className="text-[10px] text-red-300 mt-1">⏳ Promoção encerra em: {new Date(promoEndsAt).toLocaleString('pt-BR')}</p>
                )}
              </div>
            )}
            <div>
              <label className="text-xs text-yellow-400 font-bold block mb-1">Forma de Nome do Documento</label>
              <select value={docNameMode} onChange={e => { setDocNameMode(e.target.value); markDirty(); }} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}>
                {docModes.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
              {docNameMode === 'custom' && (
                <div className="mt-2">
                  <label className="text-xs text-yellow-300 block mb-1">Nome personalizado:</label>
                  <input value={docCustomName} onChange={e => { setDocCustomName(e.target.value); markDirty(); }} placeholder="Ex: joao-silva" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                </div>
              )}
            </div>

            {/* Agendamento automático isolado por opção */}
            <div className="rounded-xl border border-fuchsia-500/30 bg-fuchsia-950/20 p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-black text-fuchsia-300">📅 Agendamento automático</p>
                  <p className="mt-1 text-[10px] leading-relaxed text-gray-400">
                    Ativado: ao finalizar um pedido desta opção, o sistema libera automaticamente o link individual de agendamento. Desativado: mantém o processo manual atual do ADM.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAutoScheduleToggle}
                  disabled={autoScheduleSaving}
                  className={`min-w-[94px] rounded-lg border px-3 py-2 text-[11px] font-black transition-all ${autoScheduleEnabled
                    ? 'border-fuchsia-400/60 bg-fuchsia-500/25 text-fuchsia-100'
                    : 'border-gray-600 bg-black/30 text-gray-400'} disabled:cursor-wait disabled:opacity-60`}
                >
                  {autoScheduleSaving ? 'SALVANDO...' : autoScheduleEnabled ? 'ATIVADO' : 'DESATIVADO'}
                </button>
              </div>
              {autoScheduleEnabled && (
                <p className="mt-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2 py-1.5 text-[10px] text-emerald-300">
                  Pedidos novos recebem o link ao finalizar. Pedidos antigos elegíveis sem agendamento são liberados quando o cliente entra na vitrine ou em Acompanhar Pedido.
                </p>
              )}
            </div>

            {/* Comissão de Indicação */}
            <div>
              <label className="text-xs text-yellow-300 font-bold block mb-1">💰 Comissão de Indicação (R$)</label>
              <input
                value={commissionValue}
                onChange={e => { setCommissionValue(e.target.value); markDirty(); }}
                placeholder="Ex: 50 (para R$ 50,00)"
                type="number"
                min="0"
                step="1"
                style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: parseFloat(commissionValue) > 0 ? '#eab308' : '#555' }}
              />
              {parseFloat(commissionValue) > 0 && (
                <p className="text-[10px] text-yellow-300 mt-1">💵 Comissão: R$ {parseFloat(commissionValue).toFixed(2).replace('.', ',')} por indicação</p>
              )}
            </div>

            {/* Especificação/Descrição */}
            <div>
              <label className="text-xs text-cyan-400 font-bold block mb-1">📋 Especificação do Produto (exibida ao cliente)</label>
              <textarea
                value={description}
                onChange={e => { setDescription(e.target.value); markDirty(); }}
                placeholder="Ex: Inclui criação de conta, configuração do app, foto de perfil agendada..."
                rows={3}
                style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: description ? '#06b6d4' : '#555', resize: 'vertical' }}
              />
              {description && <p className="text-[10px] text-cyan-300 mt-1">Preview: {description.slice(0, 80)}{description.length > 80 ? '...' : ''}</p>}
            </div>

            {/* Aparência exclusiva desta opção na vitrine */}
            <div className="rounded-lg border border-purple-500/30 bg-purple-950/20 p-3 space-y-3">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold text-purple-300 flex items-center gap-1"><Palette className="w-3 h-3" /> Aparência deste card na vitrine</p>
                  <p className="text-[10px] text-gray-400">Vazio = mantém exatamente a aparência atual herdada do produto.</p>
                </div>
                <button type="button" onClick={() => { setCardBorderColor(''); setCardBgColor(''); setCardTextColor(''); setCardButtonColor(''); setCardAccentColor(''); markDirty(); }} className="text-[10px] font-bold text-gray-300 hover:text-white underline">
                  Restaurar padrão
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <ColorPicker label="Borda" value={cardBorderColor} onChange={v => { setCardBorderColor(v); markDirty(); }} defaultDisplay="Produto" />
                <ColorPicker label="Fundo" value={cardBgColor} onChange={v => { setCardBgColor(v); markDirty(); }} defaultDisplay="Produto" />
                <ColorPicker label="Texto" value={cardTextColor} onChange={v => { setCardTextColor(v); markDirty(); }} defaultDisplay="Produto" />
                <ColorPicker label="Botão Carrinho" value={cardButtonColor} onChange={v => { setCardButtonColor(v); markDirty(); }} defaultDisplay="Produto" />
                <ColorPicker label="Destaque" value={cardAccentColor} onChange={v => { setCardAccentColor(v); markDirty(); }} defaultDisplay="Produto" />
              </div>
              <div className="overflow-hidden rounded-lg border" style={{ borderColor: cardBorderColor || '#ffffff22', background: cardBgColor || '#0b1020' }}>
                <div className="h-1" style={{ background: cardAccentColor || cardBorderColor || '#7c3aed' }} />
                <div className="p-2">
                  <p className="text-[9px] font-black uppercase tracking-wider" style={{ color: cardAccentColor || '#a855f7' }}>Prévia da opção</p>
                  <p className="mt-1 text-xs font-black" style={{ color: cardTextColor || '#ffffff' }}>{label || 'Nome da opção'}</p>
                  <div className="mt-2 inline-flex rounded px-2 py-1 text-[9px] font-black" style={{ background: cardButtonColor || '#ffffff', color: cardTextColor || '#000000' }}>Carrinho</div>
                </div>
              </div>
            </div>

            <StorefrontWallpaperEditor key={`option-wallpaper-${opt.id}`} scope="option" value={wallpaper}
              onChange={next => { setWallpaper(next); markDirty(); }} product={product}
              option={{ ...opt, label, price, originalPrice, description, warranty, promoEndsAt: promoEndsAt ? new Date(promoEndsAt).getTime() : null }}
              onUploadingChange={setWallpaperUploading} disabled={saving} />

            {/* Garantia */}
            <div>
              <label className="text-xs text-emerald-400 font-bold block mb-1">🛡️ Garantia (opcional)</label>
              <input
                value={warranty}
                onChange={e => { setWarranty(e.target.value); markDirty(); }}
                placeholder="Ex: 25 corridas ou 7 dias (o que chegar primeiro)"
                style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: warranty ? '#10b981' : '#555' }}
              />
              {warranty && <p className="text-[10px] text-emerald-300 mt-1">Garantia: {warranty}</p>}
            </div>

            {/* BOTÃO SALVAR - SEMPRE VISÍVEL */}
            <Button onClick={handleSave} disabled={wallpaperUploading || saving} size="sm" className={`w-full text-white text-xs ${dirty ? 'bg-green-600 hover:bg-green-700 animate-pulse' : 'bg-green-700/50 hover:bg-green-700'}`}>
              <Save className="w-3 h-3 mr-1" /> {dirty ? 'SALVAR ALTERAÇÕES' : 'Salvar'}
            </Button>
          </div>

          {/* === DOCUMENTOS DINÂMICOS === */}
          <div className="p-3 bg-black/40 rounded-lg border border-blue-500/20 space-y-3">
            <p className="text-xs text-blue-400 font-bold flex items-center gap-1"><FileText className="w-3 h-3" /> Documentos Exigidos ({totalDocs})</p>
            <p className="text-[10px] text-gray-500">Adicione os documentos que o cliente precisa enviar. Você pode digitar qualquer nome (ex: CNH, Foto Perfil, Comprovante de Residência, etc).</p>

            {/* Lista de documentos existentes */}
            {totalDocs > 0 && (
              <div className="space-y-2">
                {opt.documents.map((doc, idx) => (
                  <div key={doc.id} className="bg-black/30 px-3 py-2 rounded-lg space-y-2">
                    <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                      <span className="text-xs text-gray-500 w-5">{idx + 1}.</span>
                      <FileText className="w-3 h-3 text-blue-400 flex-shrink-0" />
                      <span className="flex-1 text-sm font-medium">{doc.label}</span>
                      <div className="flex gap-1 flex-shrink-0">
                        <button onClick={() => { setEditingDocId(doc.id); setEditDocLabel(doc.label); setEditDocInputSource(doc.inputSource || 'both'); setEditDocInstruction((doc as any).instruction || ''); setEditDocExampleText((doc as any).exampleText || ''); }} className="p-1 text-blue-400 hover:bg-blue-500/20 rounded" title="Editar documento"><Edit2 className="w-3 h-3" /></button>
                        <button onClick={() => deleteDocMut.mutate({ id: doc.id })} className="p-1 text-red-400 hover:bg-red-500/20 rounded" title="Remover documento"><Trash2 className="w-3 h-3" /></button>
                      </div>
                    </div>
                    {/* Modal de edição de documento */}
                    {editingDocId === doc.id && (
                      <div className="bg-blue-900/20 border border-blue-500/40 rounded-lg p-3 space-y-3">
                        <p className="text-[10px] text-blue-400 font-bold">Editando documento</p>
                        <div>
                          <label className="text-[10px] text-gray-400 block mb-1">Nome do Documento</label>
                          <input value={editDocLabel} onChange={e => setEditDocLabel(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                        </div>
                        <div>
                          <label className="text-[10px] text-gray-400 block mb-1">Tipo de Entrada</label>
                          <select value={editDocInputSource} onChange={e => setEditDocInputSource(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}>
                            <option value="both">Câmera e Galeria</option>
                            <option value="camera">Apenas Câmera</option>
                            <option value="gallery">Apenas Galeria</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] text-gray-400 block mb-2">Foto Exemplo</label>
                          {doc.exampleImageUrl ? (
                            <div className="flex items-center gap-2 mb-2">
                              <img src={doc.exampleImageUrl} alt="Exemplo" className="w-12 h-12 rounded-lg object-cover border border-green-500/50" />
                              <button onClick={() => removeExampleMut.mutate({ docId: doc.id })} className="p-1 text-red-400 hover:bg-red-500/20 rounded" title="Remover foto"><Trash2 className="w-3 h-3" /></button>
                            </div>
                          ) : null}
                          <label className="flex items-center gap-1.5 cursor-pointer text-[10px] text-blue-400 hover:text-blue-300 transition-colors bg-blue-500/10 hover:bg-blue-500/20 px-2 py-1.5 rounded">
                            <ImagePlus className="w-3 h-3" />
                            <span>{doc.exampleImageUrl ? 'Trocar foto' : 'Adicionar foto'}</span>
                            <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              if (!file.type.startsWith('image/')) { toast.error('Selecione uma imagem'); return; }
                              if (file.size > 5 * 1024 * 1024) { toast.error('Máx 5MB'); return; }
                              const reader = new FileReader();
                              reader.onload = () => {
                                const result = reader.result as string;
                                uploadExampleMut.mutate({ docId: doc.id, imageBase64: result.split(',')[1], mimeType: file.type });
                              };
                              reader.readAsDataURL(file);
                            }} />
                          </label>
                          {uploadExampleMut.isPending && <Loader2 className="w-3 h-3 text-blue-400 animate-spin" />}
                        </div>
                        <div>
                          <label className="text-[10px] text-amber-400 font-bold block mb-1">📌 Instrução para o cliente (exibida na tela de upload)</label>
                          <textarea
                            value={editDocInstruction}
                            onChange={e => setEditDocInstruction(e.target.value)}
                            placeholder="Ex: Envie uma foto do documento original, nítida e sem cortes..."
                            rows={3}
                            style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: editDocInstruction ? '#f59e0b' : '#555', resize: 'vertical' }}
                          />
                          {editDocInstruction && <p className="text-[10px] text-amber-300 mt-1">Preview: {editDocInstruction.slice(0, 80)}{editDocInstruction.length > 80 ? '...' : ''}</p>}
                        </div>
                        <div>
                          <label className="text-[10px] text-blue-400 font-bold block mb-1">📘 Texto ao lado da foto de exemplo (bloco azul)</label>
                          <textarea
                            value={editDocExampleText}
                            onChange={e => setEditDocExampleText(e.target.value)}
                            placeholder="Ex: Foto frontal do rosto, bem iluminada&#10;Sem óculos escuros ou boné&#10;Fundo neutro (parede branca ou clara)"
                            rows={4}
                            style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: editDocExampleText ? '#3b82f6' : '#555', resize: 'vertical' }}
                          />
                          {editDocExampleText && <p className="text-[10px] text-blue-300 mt-1">Preview: {editDocExampleText.slice(0, 80)}{editDocExampleText.length > 80 ? '...' : ''}</p>}
                        </div>
                        <div className="flex gap-2">
                          <Button onClick={() => { updateDocMut.mutate({ id: doc.id, label: editDocLabel.trim(), inputSource: editDocInputSource as 'camera' | 'gallery' | 'both', instruction: editDocInstruction.trim() || null, exampleText: editDocExampleText.trim() || null }); setEditingDocId(null); }} className="bg-blue-600 hover:bg-blue-700 text-white text-xs flex-1" size="sm"><Save className="w-3 h-3 mr-1" /> Salvar</Button>
                          <Button onClick={() => setEditingDocId(null)} variant="outline" className="text-white border-gray-600 hover:bg-white/10 text-xs flex-1" size="sm"><X className="w-3 h-3 mr-1" /> Cancelar</Button>
                        </div>
                      </div>
                    )}
                    {/* Upload de foto exemplo */}
                    <div className="flex items-center gap-2 ml-7">
                      {doc.exampleImageUrl ? (
                        <div className="flex items-center gap-2">
                          <img src={doc.exampleImageUrl} alt="Exemplo" className="w-10 h-10 rounded-lg object-cover border border-green-500/50" />
                          <span className="text-[10px] text-green-400">Foto exemplo</span>
                          <button onClick={() => removeExampleMut.mutate({ docId: doc.id })} className="p-1 text-red-400 hover:bg-red-500/20 rounded" title="Remover foto exemplo"><X className="w-3 h-3" /></button>
                        </div>
                      ) : (
                        <label className="flex items-center gap-1.5 cursor-pointer text-[10px] text-gray-400 hover:text-blue-400 transition-colors">
                          <ImagePlus className="w-3 h-3" />
                          <span>Adicionar foto exemplo</span>
                          <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            if (!file.type.startsWith('image/')) { toast.error('Selecione uma imagem'); return; }
                            if (file.size > 5 * 1024 * 1024) { toast.error('M\u00e1x 5MB'); return; }
                            const reader = new FileReader();
                            reader.onload = () => {
                              const result = reader.result as string;
                              uploadExampleMut.mutate({ docId: doc.id, imageBase64: result.split(',')[1], mimeType: file.type });
                            };
                            reader.readAsDataURL(file);
                          }} />
                        </label>
                      )}
                      {uploadExampleMut.isPending && <Loader2 className="w-3 h-3 text-blue-400 animate-spin" />}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Formulário para adicionar novo documento */}
            <div className="flex gap-2 items-end">
              <div className="flex-1">
                <label className="text-[10px] text-gray-400 block mb-1">Nome do Documento</label>
                <input value={newDocLabel} onChange={e => setNewDocLabel(e.target.value)} placeholder="Ex: CNH, Foto Perfil, Alvará..." style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && newDocLabel.trim()) {
                      createDocMut.mutate({ optionId: opt.id, label: newDocLabel.trim(), sortOrder: totalDocs });
                    }
                  }}
                />
              </div>
              <Button onClick={() => {
                if (!newDocLabel.trim()) { toast.error("Digite o nome do documento"); return; }
                createDocMut.mutate({ optionId: opt.id, label: newDocLabel.trim(), sortOrder: totalDocs });
              }} className="bg-blue-600 hover:bg-blue-700 text-white text-xs" size="sm" disabled={createDocMut.isPending}>
                <Plus className="w-3 h-3" />
              </Button>
            </div>
          </div>

          {/* === TIERS DE GARANTIA === */}
          <div className="p-3 bg-black/40 rounded-lg border border-emerald-500/20 space-y-3">
            <p className="text-xs text-emerald-400 font-bold flex items-center gap-1">🛡️ Tiers de Garantia ({opt.warrantyTiers?.length || 0})</p>
            <p className="text-[10px] text-gray-500">Cada tier define um nível de garantia com preço diferente. Ex: 25 corridas = R$400 | 100 corridas = R$600.</p>

            {/* Lista de tiers existentes */}
            {(opt.warrantyTiers || []).length > 0 && (
              <div className="space-y-2">
                {(opt.warrantyTiers || []).map((tier, idx) => (
                  <div key={tier.id}>
                    {editingTierId === tier.id ? (
                      /* Formulário inline de edição */
                      <div className="bg-emerald-900/20 border border-emerald-500/40 rounded-lg p-3 space-y-2">
                        <p className="text-[10px] text-emerald-400 font-bold">Editando tier {idx + 1}</p>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] text-gray-400 block mb-1">Tipo</label>
                            <select value={editTierType} onChange={e => setEditTierType(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}>
                              <option value="corridas">Corridas</option>
                              <option value="dias">Dias</option>
                              <option value="semanas">Semanas</option>
                              <option value="meses">Meses</option>
                              <option value="anos">Anos</option>
                              <option value="livre">Texto livre</option>
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] text-gray-400 block mb-1">{editTierType === 'livre' ? 'Texto' : 'Quantidade'}</label>
                            <input value={editTierValue} onChange={e => setEditTierValue(e.target.value)} placeholder={editTierType === 'livre' ? 'Ex: Vitalício' : 'Ex: 25'} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                          </div>
                        </div>
                        <div>
                          <label className="text-[10px] text-gray-400 block mb-1">Complemento (opcional)</label>
                          <input value={editTierLabel} onChange={e => setEditTierLabel(e.target.value)} placeholder="Ex: ou 7 dias (o que chegar primeiro)" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] text-gray-400 block mb-1">Preço</label>
                            <input value={editTierPrice} onChange={e => setEditTierPrice(e.target.value)} placeholder="Ex: R$ 400,00" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: editTierPrice ? '#10b981' : '#555' }} />
                          </div>
                          <div>
                            <label className="text-[10px] text-orange-400 block mb-1">Preço Original (riscado)</label>
                            <input value={editTierOriginalPrice} onChange={e => setEditTierOriginalPrice(e.target.value)} placeholder="Opcional" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: editTierOriginalPrice ? '#f97316' : '#555' }} />
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            onClick={() => {
                              if (!editTierPrice.trim()) { toast.error('Preencha o preço'); return; }
                              const val = editTierType === 'livre' ? 0 : parseInt(editTierValue) || 0;
                              const lbl = editTierType === 'livre' ? (editTierValue || 'Livre') : editTierLabel;
                              updateTierMut.mutate({
                                id: tier.id,
                                warrantyType: editTierType,
                                warrantyValue: val,
                                warrantyLabel: lbl || '',
                                price: editTierPrice,
                                originalPrice: editTierOriginalPrice || '',
                              });
                            }}
                            className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                            size="sm"
                            disabled={updateTierMut.isPending}
                          >
                            {updateTierMut.isPending ? 'Salvando...' : 'Salvar'}
                          </Button>
                          <Button onClick={() => setEditingTierId(null)} variant="outline" size="sm" className="text-xs">Cancelar</Button>
                        </div>
                      </div>
                    ) : (
                      /* Exibição normal */
                      <div className="flex items-center gap-2 bg-black/30 px-3 py-2 rounded-lg">
                        <span className="text-xs text-gray-500 w-4">{idx + 1}.</span>
                        <span className="flex-1 text-xs font-medium text-emerald-300">
                          {tier.warrantyValue > 0 ? `${tier.warrantyValue} ${tier.warrantyType}` : tier.warrantyType}
                          {tier.warrantyLabel ? ` (${tier.warrantyLabel})` : ''}
                        </span>
                        {tier.originalPrice && tier.originalPrice.trim() !== '' && (
                          <span className="text-xs text-gray-400 line-through">{tier.originalPrice}</span>
                        )}
                        <span className="text-xs font-bold text-green-400 bg-green-500/10 px-2 py-0.5 rounded">{tier.price}</span>
                        {tier.isActive === 0 && <span className="text-[10px] text-gray-500">(inativo)</span>}
                        <button
                          onClick={() => {
                            setEditingTierId(tier.id);
                            setEditTierType(tier.warrantyType);
                            setEditTierValue(tier.warrantyValue > 0 ? String(tier.warrantyValue) : (tier.warrantyLabel || ''));
                            setEditTierLabel(tier.warrantyValue > 0 ? (tier.warrantyLabel || '') : '');
                            setEditTierPrice(tier.price);
                            setEditTierOriginalPrice(tier.originalPrice || '');
                          }}
                          className="p-1 text-blue-400 hover:bg-blue-500/20 rounded"
                          title="Editar"
                        >
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                        </button>
                        <button onClick={() => { if (confirm('Remover este tier?')) deleteTierMut.mutate({ id: tier.id }); }} className="p-1 text-red-400 hover:bg-red-500/20 rounded" title="Remover"><Trash2 className="w-3 h-3" /></button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Formulário para novo tier */}
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-gray-400 block mb-1">Tipo de Garantia</label>
                  <select value={newTierType} onChange={e => setNewTierType(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}>
                    <option value="corridas">Corridas</option>
                    <option value="dias">Dias</option>
                    <option value="semanas">Semanas</option>
                    <option value="meses">Meses</option>
                    <option value="anos">Anos</option>
                    <option value="livre">Texto livre</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] text-gray-400 block mb-1">{newTierType === 'livre' ? 'Texto da Garantia' : 'Quantidade'}</label>
                  <input value={newTierValue} onChange={e => setNewTierValue(e.target.value)} placeholder={newTierType === 'livre' ? 'Ex: Vitalício' : 'Ex: 25'} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-gray-400 block mb-1">Complemento (opcional)</label>
                <input value={newTierLabel} onChange={e => setNewTierLabel(e.target.value)} placeholder="Ex: ou 7 dias (o que chegar primeiro)" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-gray-400 block mb-1">Preço deste Tier</label>
                  <input value={newTierPrice} onChange={e => setNewTierPrice(e.target.value)} placeholder="Ex: R$ 400,00" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: newTierPrice ? '#10b981' : '#555' }} />
                </div>
                <div>
                  <label className="text-[10px] text-orange-400 block mb-1">Preço Original (riscado)</label>
                  <input value={newTierOriginalPrice} onChange={e => setNewTierOriginalPrice(e.target.value)} placeholder="Opcional" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px', borderColor: newTierOriginalPrice ? '#f97316' : '#555' }} />
                </div>
              </div>
              <Button
                onClick={() => {
                  if (!newTierPrice.trim()) { toast.error('Preencha o preço'); return; }
                  const val = newTierType === 'livre' ? 0 : parseInt(newTierValue) || 0;
                  const label = newTierType === 'livre' ? (newTierValue || 'Livre') : undefined;
                  createTierMut.mutate({
                    optionId: opt.id,
                    warrantyType: newTierType,
                    warrantyValue: val,
                    warrantyLabel: newTierLabel || label || '',
                    price: newTierPrice,
                    originalPrice: newTierOriginalPrice || '',
                    sortOrder: (opt.warrantyTiers || []).length,
                  });
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs w-full"
                size="sm"
                disabled={createTierMut.isPending}
              >
                <Plus className="w-3 h-3 mr-1" /> {createTierMut.isPending ? 'Adicionando...' : 'Adicionar Tier de Garantia'}
              </Button>
            </div>
          </div>

          {/* === PERGUNTAS INDIVIDUAIS === */}
          <QuestionFormManager opt={opt} productId={productId} allProducts={allProducts}/>
        </div>
      )}
    </div>
  );
}

export default function AdminProducts() {
  const utils = trpc.useUtils();
  const { data: productsList, isLoading } = trpc.products.list.useQuery();

  const [expandedProduct, setExpandedProduct] = useState<number | null>(null);
  const [editingProduct, setEditingProduct] = useState<number | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create product form
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newButtonText, setNewButtonText] = useState("COMPRAR");
  const [newCardColor, setNewCardColor] = useState("");
  const [newCardBgColor, setNewCardBgColor] = useState("");
  const [newCardTextColor, setNewCardTextColor] = useState("");
  const [newCardBtnColor, setNewCardBtnColor] = useState("");
  const [newWallpaper, setNewWallpaper] = useState<StorefrontWallpaperDraft>(() => wallpaperDraft());
  const [newWallpaperUploading, setNewWallpaperUploading] = useState(false);

  // Edit product form
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editButtonText, setEditButtonText] = useState("");
  const [editCardColor, setEditCardColor] = useState("");
  const [editCardBgColor, setEditCardBgColor] = useState("");
  const [editCardTextColor, setEditCardTextColor] = useState("");
  const [editCardBtnColor, setEditCardBtnColor] = useState("");
  const [editWallpaper, setEditWallpaper] = useState<StorefrontWallpaperDraft>(() => wallpaperDraft());
  const [editWallpaperUploading, setEditWallpaperUploading] = useState(false);
  const [editWallpaperSession, setEditWallpaperSession] = useState(0);
  const [editBadgeBgColor, setEditBadgeBgColor] = useState("");
  const [editBadgeTextColor, setEditBadgeTextColor] = useState("");
  const [editBadgeBorderColor, setEditBadgeBorderColor] = useState("");
  const [editBadgeSize, setEditBadgeSize] = useState("");
  const [editBadgeAlign, setEditBadgeAlign] = useState("");
  const [editResellerDiscount, setEditResellerDiscount] = useState<string>("");
  const [editDeliveryDays, setEditDeliveryDays] = useState<string>("");

  // New option form
  const [newOptLabel, setNewOptLabel] = useState("");
  const [newOptBasePrice, setNewOptBasePrice] = useState("");
  const [newOptPrice, setNewOptPrice] = useState("");
  const [newOptPromoEndsAt, setNewOptPromoEndsAt] = useState("");
  const [newOptType, setNewOptType] = useState("standard");
  const [newOptDocNameMode, setNewOptDocNameMode] = useState("none");
  const [newOptDocCustomName, setNewOptDocCustomName] = useState("");
  const [newOptWallpaper, setNewOptWallpaper] = useState<StorefrontWallpaperDraft>(() => wallpaperDraft());
  const [newOptWallpaperUploading, setNewOptWallpaperUploading] = useState(false);
  useEffect(() => {
    setNewOptWallpaper(wallpaperDraft());
    setNewOptWallpaperUploading(false);
  }, [expandedProduct]);

  // Drag-and-drop state
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  const reorderMut = trpc.products.reorder.useMutation({
    onSuccess: () => { utils.products.list.invalidate(); toast.success("Ordem atualizada!"); },
    onError: () => toast.error("Erro ao reordenar"),
  });

  const handleDragStart = useCallback((e: React.DragEvent, productId: number) => {
    setDraggedId(productId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(productId));
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, productId: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (draggedId !== productId) setDragOverId(productId);
  }, [draggedId]);

  const handleDragLeave = useCallback(() => {
    setDragOverId(null);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent, targetId: number) => {
    e.preventDefault();
    setDragOverId(null);
    if (!draggedId || draggedId === targetId) { setDraggedId(null); return; }
    const currentProducts = (productsList || []) as ProductWithRelations[];
    const currentOrder = currentProducts.map(p => p.id);
    const fromIdx = currentOrder.indexOf(draggedId);
    const toIdx = currentOrder.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) { setDraggedId(null); return; }
    const newOrder = [...currentOrder];
    newOrder.splice(fromIdx, 1);
    newOrder.splice(toIdx, 0, draggedId);
    reorderMut.mutate({ orderedIds: newOrder });
    setDraggedId(null);
  }, [draggedId, productsList, reorderMut]);

  const handleDragEnd = useCallback(() => {
    setDraggedId(null);
    setDragOverId(null);
  }, []);

  const createMut = trpc.products.create.useMutation({ onSuccess: () => { utils.products.list.invalidate(); resetCreateForm(); setShowCreateForm(false); toast.success("Card criado!"); } });
  const updateMut = trpc.products.update.useMutation({ onSuccess: () => { utils.products.list.invalidate(); setEditingProduct(null); toast.success("Card atualizado!"); } });
  const deleteMut = trpc.products.delete.useMutation({ onSuccess: () => { utils.products.list.invalidate(); toast.success("Card excluído!"); } });
  const toggleMut = trpc.products.toggle.useMutation({ onSuccess: () => utils.products.list.invalidate() });
  const cloneMut = trpc.products.cloneComplete.useMutation({
    onSuccess: async (result) => {
      await utils.products.list.invalidate();
      setExpandedProduct(result.product.id);
      toast.success(`Card completo clonado como “${result.product.name}”. Revise e ative quando estiver pronto.`);
    },
    onError: (error) => toast.error(error.message || "Não foi possível clonar o card completo."),
  });

  const createOptMut = trpc.productOptions.create.useMutation({ onSuccess: () => { utils.products.list.invalidate(); resetOptForm(); toast.success("Opção criada!"); } });
  const updateOptMut = trpc.productOptions.update.useMutation({ onSuccess: () => { utils.products.list.invalidate(); toast.success("Opção salva!"); } });
  const updateAutoScheduleMut = trpc.productOptions.update.useMutation({
    onSuccess: () => utils.products.list.invalidate(),
  });
  const deleteOptMut = trpc.productOptions.delete.useMutation({ onSuccess: () => { utils.products.list.invalidate(); toast.success("Opção excluída!"); } });
  const reorderOptMut = trpc.productOptions.reorder.useMutation({ onSuccess: () => utils.products.list.invalidate() });

  const resetCreateForm = () => { setNewName(""); setNewDesc(""); setNewButtonText("COMPRAR"); setNewCardColor(""); setNewCardBgColor(""); setNewCardTextColor(""); setNewCardBtnColor(""); setNewWallpaper(wallpaperDraft()); setNewWallpaperUploading(false); };
  const resetOptForm = () => {
    setNewOptLabel(""); setNewOptBasePrice(""); setNewOptPrice(""); setNewOptPromoEndsAt(""); setNewOptType("standard");
    setNewOptDocNameMode("none"); setNewOptDocCustomName("");
    setNewOptWallpaper(wallpaperDraft()); setNewOptWallpaperUploading(false);
  };

  const startEdit = (p: ProductWithRelations) => {
    setEditingProduct(p.id); setEditName(p.name); setEditDesc(p.description || "");
    setEditButtonText(p.buttonText || "COMPRAR"); setEditCardColor(p.cardColor || "");
    setEditCardBgColor(p.cardBgColor || ""); setEditCardTextColor(p.cardTextColor || "");
    setEditCardBtnColor(p.cardBtnColor || "");
    setEditWallpaper(wallpaperDraft(p)); setEditWallpaperUploading(false);
    setEditWallpaperSession(session => session + 1);
    setEditBadgeBgColor(p.badgeBgColor || "");
    setEditBadgeTextColor(p.badgeTextColor || "");
    setEditBadgeBorderColor(p.badgeBorderColor || "");
    setEditBadgeSize(p.badgeSize || "");
    setEditBadgeAlign(p.badgeAlign || "");
    setEditResellerDiscount((p as any).resellerDiscount != null ? String((p as any).resellerDiscount) : "");
    setEditDeliveryDays((p as any).deliveryDays || "");
  };


  const products = (productsList || []) as ProductWithRelations[];

  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      <AdminHeader
        title="Cards de Serviço"
        icon={<Package className="w-5 h-5" />}
        stackOnMobile
        rightContent={
          <Button
            onClick={() => setShowCreateForm(!showCreateForm)}
            className="bg-purple-600 hover:bg-purple-700 text-white text-xs px-3 py-1.5 h-auto whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 mr-1" /> Novo Card
          </Button>
        }
      />

      <div className="max-w-4xl mx-auto p-4 space-y-4">
        {/* Create Form */}
        {showCreateForm && (
          <div data-testid="storefront-product-create-form" className="bg-[#111128] border border-purple-500/30 rounded-xl p-5 space-y-4">
            <h3 className="text-lg font-bold text-purple-400">Criar Novo Card de Serviço</h3>
            <p className="text-xs text-gray-400">Documentos e perguntas são configurados individualmente em cada opção de compra (após criar o card).</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-sm text-gray-400 mb-1 block">Nome do Serviço *</label>
                <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Ex: CONTA UBER" style={whiteInputStyle} />
              </div>
              <div>
                <label className="text-sm text-gray-400 mb-1 block">Texto do Botão</label>
                <input value={newButtonText} onChange={e => setNewButtonText(e.target.value)} placeholder="COMPRAR" style={whiteInputStyle} />
              </div>
            </div>
            <div>
              <label className="text-sm text-gray-400 mb-1 block">Descrição</label>
              <textarea value={newDesc} onChange={e => setNewDesc(e.target.value)} placeholder="Descrição do serviço..." style={{ ...whiteInputStyle, minHeight: '70px' }} rows={3} />
            </div>
            <div className="bg-black/30 rounded-lg border border-purple-500/20 p-4 space-y-3">
              <p className="text-sm font-bold text-purple-400 flex items-center gap-1"><Palette className="w-4 h-4" /> Cores do Card</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <ColorPicker label="Cor da Borda" value={newCardColor} onChange={setNewCardColor} />
                <ColorPicker label="Cor de Fundo" value={newCardBgColor} onChange={setNewCardBgColor} />
                <ColorPicker label="Cor do Texto" value={newCardTextColor} onChange={setNewCardTextColor} />
                <ColorPicker label="Cor do Botão" value={newCardBtnColor} onChange={setNewCardBtnColor} />
              </div>
              {/* Preview mini card */}
              <div className="mt-2 p-3 rounded-lg border" style={{ borderColor: newCardColor || '#7c3aed33', backgroundColor: newCardBgColor || '#1e1b4b' }}>
                <p className="text-xs font-bold mb-1" style={{ color: newCardTextColor || '#ffffff' }}>Preview do Card</p>
                <p className="text-[10px] mb-2" style={{ color: newCardTextColor ? newCardTextColor + 'cc' : '#ffffffcc' }}>Descrição do serviço</p>
                <div className="text-[10px] font-bold text-center py-1 rounded" style={{ backgroundColor: newCardBtnColor || '#f3f4f6', color: newCardBtnColor ? '#000000' : '#000000' }}>BOTÃO</div>
              </div>
            </div>
            <StorefrontWallpaperEditor key="new-product-wallpaper" scope="product" value={newWallpaper} onChange={setNewWallpaper}
              product={{ id: 0, name: newName, description: newDesc || null, iconUrl: null, cardColor: newCardColor || null, cardBgColor: newCardBgColor || null, cardTextColor: newCardTextColor || null, cardBtnColor: newCardBtnColor || null }}
              onUploadingChange={setNewWallpaperUploading} disabled={createMut.isPending} />
            <div className="flex gap-2">
              <Button onClick={() => { if (newWallpaperUploading || createMut.isPending) return; if (!newName.trim()) { toast.error("Nome obrigatório"); return; } createMut.mutate({ name: newName, description: newDesc || undefined, buttonText: newButtonText, cardColor: newCardColor || undefined, cardBgColor: newCardBgColor || undefined, cardTextColor: newCardTextColor || undefined, cardBtnColor: newCardBtnColor || undefined, ...newWallpaper }); }} disabled={createMut.isPending || newWallpaperUploading} className="bg-green-600 hover:bg-green-700 text-white">
                {createMut.isPending ? "Criando..." : "Criar Card"}
              </Button>
              <Button onClick={() => { setShowCreateForm(false); resetCreateForm(); }} variant="outline" className="text-white border-gray-600 hover:bg-white/10">Cancelar</Button>
            </div>
          </div>
        )}

        {/* Products List */}
        {isLoading ? (
          <div className="text-center py-12"><div className="animate-spin w-8 h-8 border-4 border-purple-500 border-t-transparent rounded-full mx-auto" /></div>
        ) : products.length === 0 ? (
          <div className="text-center py-12 text-gray-400">Nenhum card criado ainda. Clique em "Novo Card" para começar.</div>
        ) : (
          products.map(product => {
            const totalQuestions = product.options.reduce((sum, opt) => sum + (opt.questions?.length || 0), 0);
            const totalDocs = product.options.reduce((sum, opt) => sum + (opt.documents?.length || 0), 0);
            return (
              <div
                key={product.id}
                onDragOver={(e) => handleDragOver(e, product.id)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, product.id)}
                className={`bg-[#111128] border rounded-xl overflow-hidden transition-all select-text ${product.isActive ? 'border-purple-500/30' : 'border-gray-700/30 opacity-60'} ${draggedId === product.id ? 'opacity-40 scale-95' : ''} ${dragOverId === product.id ? 'border-yellow-400 border-2 shadow-lg shadow-yellow-400/20' : ''}`}
                style={{ WebkitUserSelect: 'text', userSelect: 'text' }}
              >
                {/* Product Header */}
                <div className="p-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      draggable
                      onDragStart={(e) => handleDragStart(e, product.id)}
                      onDragEnd={handleDragEnd}
                      className="flex-shrink-0 cursor-grab active:cursor-grabbing touch-none"
                      title="Arraste por aqui para reordenar"
                      aria-label="Arrastar card para reordenar"
                    >
                      <GripVertical className="w-5 h-5 text-gray-500" />
                    </span>
                    {product.iconUrl ? (
                      <img src={product.iconUrl} alt={product.name} className="w-12 h-12 rounded-lg flex-shrink-0 object-cover border border-purple-500/30" />
                    ) : (
                      <div className="w-12 h-12 rounded-lg flex-shrink-0 bg-purple-500/10 border border-purple-500/30 flex items-center justify-center">
                        <Package className="w-5 h-5 text-purple-400" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <h3 className="font-bold text-sm truncate">{product.name}</h3>
                      <p className="text-xs text-gray-400 break-words">
                        {product.options.length} opções · {totalDocs} docs · {totalQuestions} perguntas
                      </p>
                    </div>

                    <div className="hidden sm:flex items-center gap-1 flex-shrink-0">
                      <button onClick={() => toggleMut.mutate({ id: product.id, isActive: !product.isActive })} className={`p-2 rounded-lg transition-colors ${product.isActive ? 'text-green-400 hover:bg-green-500/20' : 'text-gray-500 hover:bg-gray-500/20'}`} title={product.isActive ? "Desativar" : "Ativar"}>
                        {product.isActive ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      </button>
                      <button onClick={() => startEdit(product)} className="p-2 text-blue-400 hover:bg-blue-500/20 rounded-lg transition-colors" title="Editar card" aria-label={`Editar card ${product.name}`}><Edit2 className="w-4 h-4" /></button>
                      <button
                        disabled={cloneMut.isPending}
                        onClick={() => {
                          if (confirm(`Clonar o card “${product.name}” completo?\n\nA cópia incluirá imagem, opções, preços, documentos, perguntas, garantias, regras e manifestos. Ela ficará desativada até você revisar e ativar.`)) {
                            cloneMut.mutate({ id: product.id });
                          }
                        }}
                        className="p-2 text-cyan-300 hover:bg-cyan-500/20 rounded-lg transition-colors disabled:cursor-wait disabled:opacity-40"
                        title="Clonar card completo"
                        aria-label={`Clonar card completo ${product.name}`}
                      >
                        {cloneMut.isPending && cloneMut.variables?.id === product.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Copy className="w-4 h-4" />}
                      </button>
                      <button onClick={() => { if (confirm("Excluir este card e todas suas opções/perguntas?")) deleteMut.mutate({ id: product.id }); }} className="p-2 text-red-400 hover:bg-red-500/20 rounded-lg transition-colors" title="Excluir card" aria-label={`Excluir card ${product.name}`}><Trash2 className="w-4 h-4" /></button>
                      <button onClick={() => setExpandedProduct(expandedProduct === product.id ? null : product.id)} className="p-2 text-gray-400 hover:bg-white/10 rounded-lg transition-colors" title={expandedProduct === product.id ? "Fechar detalhes" : "Abrir detalhes"} aria-label={expandedProduct === product.id ? `Fechar detalhes de ${product.name}` : `Abrir detalhes de ${product.name}`}>
                        {expandedProduct === product.id ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 flex sm:hidden items-center justify-between gap-2 border-t border-purple-500/20 pt-3">
                    <button onClick={() => toggleMut.mutate({ id: product.id, isActive: !product.isActive })} className={`p-2.5 rounded-lg transition-colors ${product.isActive ? 'text-green-400 hover:bg-green-500/20' : 'text-gray-500 hover:bg-gray-500/20'}`} title={product.isActive ? "Desativar" : "Ativar"} aria-label={product.isActive ? `Desativar ${product.name}` : `Ativar ${product.name}`}>
                      {product.isActive ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
                    </button>
                    <button onClick={() => startEdit(product)} className="p-2.5 text-blue-400 hover:bg-blue-500/20 rounded-lg transition-colors" title="Editar card" aria-label={`Editar card ${product.name}`}><Edit2 className="w-5 h-5" /></button>
                    <button
                      disabled={cloneMut.isPending}
                      onClick={() => {
                        if (confirm(`Clonar o card “${product.name}” completo?\n\nA cópia incluirá imagem, opções, preços, documentos, perguntas, garantias, regras e manifestos. Ela ficará desativada até você revisar e ativar.`)) {
                          cloneMut.mutate({ id: product.id });
                        }
                      }}
                      className="p-2.5 text-cyan-300 hover:bg-cyan-500/20 rounded-lg transition-colors disabled:cursor-wait disabled:opacity-40"
                      title="Clonar card completo"
                      aria-label={`Clonar card completo ${product.name}`}
                    >
                      {cloneMut.isPending && cloneMut.variables?.id === product.id ? <Loader2 className="w-5 h-5 animate-spin" /> : <Copy className="w-5 h-5" />}
                    </button>
                    <button onClick={() => { if (confirm("Excluir este card e todas suas opções/perguntas?")) deleteMut.mutate({ id: product.id }); }} className="p-2.5 text-red-400 hover:bg-red-500/20 rounded-lg transition-colors" title="Excluir card" aria-label={`Excluir card ${product.name}`}><Trash2 className="w-5 h-5" /></button>
                    <button onClick={() => setExpandedProduct(expandedProduct === product.id ? null : product.id)} className="p-2.5 text-gray-400 hover:bg-white/10 rounded-lg transition-colors" title={expandedProduct === product.id ? "Fechar detalhes" : "Abrir detalhes"} aria-label={expandedProduct === product.id ? `Fechar detalhes de ${product.name}` : `Abrir detalhes de ${product.name}`}>
                      {expandedProduct === product.id ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                    </button>
                  </div>
                </div>

                {/* Edit Form */}
                {editingProduct === product.id && (
                  <div data-testid="storefront-product-edit-form" className="border-t border-purple-500/20 p-4 bg-[#0d0d22] space-y-4">
                    <h4 className="text-sm font-bold text-purple-400">Editar Card</h4>
                    <div>
                      <label className="text-xs text-gray-400 block mb-2">Foto do Card</label>
                      <ImageUploader productId={product.id} currentUrl={product.iconUrl} onUploaded={() => utils.products.list.invalidate()} />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div><label className="text-xs text-gray-400 block mb-1">Nome</label><input value={editName} onChange={e => setEditName(e.target.value)} style={whiteInputStyle} /></div>
                      <div><label className="text-xs text-gray-400 block mb-1">Texto Botão</label><input value={editButtonText} onChange={e => setEditButtonText(e.target.value)} style={whiteInputStyle} /></div>
                    </div>
                    <div><label className="text-xs text-gray-400 block mb-1">Descrição</label><textarea value={editDesc} onChange={e => setEditDesc(e.target.value)} style={{ ...whiteInputStyle, minHeight: '80px' }} rows={4} /></div>
                    <div className="bg-black/30 rounded-lg border border-purple-500/20 p-3 space-y-3">
                      <p className="text-xs font-bold text-purple-400 flex items-center gap-1"><Palette className="w-3 h-3" /> Cores do Card</p>
                      <div className="grid grid-cols-2 gap-3">
                        <ColorPicker label="Borda" value={editCardColor} onChange={setEditCardColor} />
                        <ColorPicker label="Fundo" value={editCardBgColor} onChange={setEditCardBgColor} />
                        <ColorPicker label="Texto" value={editCardTextColor} onChange={setEditCardTextColor} />
                        <ColorPicker label="Botão" value={editCardBtnColor} onChange={setEditCardBtnColor} />
                      </div>
                      {/* Preview mini card */}
                      <div className="p-2 rounded-lg border" style={{ borderColor: editCardColor || '#7c3aed33', backgroundColor: editCardBgColor || '#1e1b4b' }}>
                        <p className="text-[10px] font-bold" style={{ color: editCardTextColor || '#ffffff' }}>Preview</p>
                        <div className="text-[9px] font-bold text-center py-0.5 rounded mt-1" style={{ backgroundColor: editCardBtnColor || '#f3f4f6', color: '#000' }}>BOTÃO</div>
                      </div>
                    </div>
                    <StorefrontWallpaperEditor key={`edit-product-wallpaper-${product.id}-${editWallpaperSession}`} scope="product" value={editWallpaper} onChange={setEditWallpaper}
                      product={{ ...product, name: editName, description: editDesc || null, cardColor: editCardColor || null, cardBgColor: editCardBgColor || null, cardTextColor: editCardTextColor || null, cardBtnColor: editCardBtnColor || null, badgeBgColor: editBadgeBgColor || null, badgeTextColor: editBadgeTextColor || null, badgeBorderColor: editBadgeBorderColor || null, badgeSize: editBadgeSize || null, badgeAlign: editBadgeAlign || null, deliveryDays: editDeliveryDays || null }}
                      option={product.options.find(option => option.isActive === 1) || product.options[0]}
                      onUploadingChange={setEditWallpaperUploading} disabled={updateMut.isPending} />
                    <div className="bg-black/30 rounded-lg border border-cyan-400/40 p-3 space-y-3">
                      <p className="text-xs font-bold text-cyan-200 flex items-center gap-1"><Palette className="w-3 h-3" /> Selo do produto na vitrine (card pequeno e grande)</p>
                      <p className="text-[11px] text-gray-400">Personalize somente o selo do cabeçalho, sem mudar o nome do produto. Limpar restaura o padrão.</p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <ColorPicker label="Fundo do selo" value={editBadgeBgColor} onChange={setEditBadgeBgColor} />
                        <ColorPicker label="Texto do selo" value={editBadgeTextColor} onChange={setEditBadgeTextColor} />
                        <ColorPicker label="Borda do selo" value={editBadgeBorderColor} onChange={setEditBadgeBorderColor} />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="text-xs text-gray-300">Tamanho
                          <select aria-label="Tamanho do selo" value={editBadgeSize} onChange={e => setEditBadgeSize(e.target.value)} style={whiteInputStyle}>
                            <option value="">Padrão</option><option value="small">Pequeno</option><option value="medium">Médio</option><option value="large">Grande</option>
                          </select>
                        </label>
                        <label className="text-xs text-gray-300">Alinhamento
                          <select aria-label="Alinhamento do selo" value={editBadgeAlign} onChange={e => setEditBadgeAlign(e.target.value)} style={whiteInputStyle}>
                            <option value="">Padrão (esquerda)</option><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option>
                          </select>
                        </label>
                      </div>
                      <div className={`flex ${editBadgeAlign === 'center' ? 'justify-center' : editBadgeAlign === 'right' ? 'justify-end' : 'justify-start'}`}>
                        <span className={`inline-flex max-w-full items-center rounded-xl border-2 font-black text-center uppercase break-words ${editBadgeSize === 'small' ? 'px-3 py-1.5 text-xs' : editBadgeSize === 'medium' ? 'px-4 py-2 text-sm' : 'px-5 py-2.5 text-base'}`} style={{ backgroundColor: editBadgeBgColor || '#1d4ed8', color: editBadgeTextColor || '#ffffff', borderColor: editBadgeBorderColor || '#67e8f9' }}>{editName}</span>
                      </div>
                      <button type="button" className="text-xs font-bold text-cyan-300 underline" onClick={() => { setEditBadgeBgColor(""); setEditBadgeTextColor(""); setEditBadgeBorderColor(""); setEditBadgeSize(""); setEditBadgeAlign(""); }}>Restaurar padrão do selo</button>
                    </div>
                    {/* Desconto Revendedor por produto */}
                    <div className="bg-black/30 rounded-lg border border-yellow-500/20 p-3 space-y-2">
                      <p className="text-xs font-bold text-yellow-400 flex items-center gap-1">🏷️ Desconto Revendedor</p>
                      <p className="text-[10px] text-gray-400">% de desconto específica para este produto quando acessado por revendedor. Deixe vazio para usar a % global do cadastro do revendedor.</p>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={editResellerDiscount}
                          onChange={e => setEditResellerDiscount(e.target.value)}
                          placeholder="Ex: 25 (deixe vazio para usar % global)"
                          style={{ ...whiteInputStyle, maxWidth: '220px' }}
                        />
                        <span className="text-yellow-400 font-bold text-sm">%</span>
                        {editResellerDiscount && <span className="text-[10px] text-green-400">Revendedor paga {(100 - parseFloat(editResellerDiscount || '0')).toFixed(0)}% do preço</span>}
                      </div>
                    </div>
                    <div>
                      <label className="text-xs text-gray-400 block mb-1">⏳ Prazo de Entrega (exibido no bot)</label>
                      <input
                        value={editDeliveryDays}
                        onChange={e => setEditDeliveryDays(e.target.value)}
                        placeholder="Ex: 2 a 5 dias úteis"
                        style={{ ...whiteInputStyle, maxWidth: '280px' }}
                      />
                    </div>
                    <div className="flex gap-2">
                      <Button onClick={() => {
                        if (editWallpaperUploading || updateMut.isPending) return;
                        const discountVal = editResellerDiscount.trim() !== '' ? parseFloat(editResellerDiscount) : null;
                        updateMut.mutate({ id: product.id, name: editName, description: editDesc || null, buttonText: editButtonText, cardColor: editCardColor || null, cardBgColor: editCardBgColor || null, cardTextColor: editCardTextColor || null, cardBtnColor: editCardBtnColor || null, badgeBgColor: editBadgeBgColor || null, badgeTextColor: editBadgeTextColor || null, badgeBorderColor: editBadgeBorderColor || null, badgeSize: editBadgeSize || null, badgeAlign: editBadgeAlign || null, resellerDiscount: discountVal !== null && !isNaN(discountVal) ? discountVal : null, deliveryDays: editDeliveryDays.trim() || null, ...editWallpaper } as any);
                      }} disabled={updateMut.isPending || editWallpaperUploading} className="bg-green-600 hover:bg-green-700 text-white text-sm"><Save className="w-3 h-3 mr-1" /> Salvar Card</Button>
                      <Button onClick={() => setEditingProduct(null)} variant="outline" className="text-white border-gray-600 hover:bg-white/10 text-sm"><X className="w-3 h-3 mr-1" /> Cancelar</Button>
                    </div>
                  </div>
                )}

                {/* Expanded: Image + Options (com docs dinâmicos + perguntas) */}
                {expandedProduct === product.id && (
                  <div className="border-t border-purple-500/20 p-4 bg-[#0d0d22] space-y-6">
                    {/* IMAGE SECTION */}
                    <div>
                      <h4 className="text-sm font-bold text-purple-400 flex items-center gap-2 mb-3"><ImagePlus className="w-4 h-4" /> Foto do Card</h4>
                      <ImageUploader productId={product.id} currentUrl={product.iconUrl} onUploaded={() => utils.products.list.invalidate()} />
                    </div>

                    {/* OPTIONS com documentos dinâmicos e perguntas integrados */}
                    <div>
                      <h4 className="text-sm font-bold text-green-400 flex items-center gap-2 mb-3"><DollarSign className="w-4 h-4" /> Opções de Compra ({product.options.length})</h4>
                      <p className="text-xs text-gray-500 mb-3">Cada opção tem seus próprios documentos e perguntas. Clique na seta para expandir e configurar.</p>

                      {product.options.length > 0 && (
                        <div className="space-y-3 mb-4">
                          {product.options.map((opt, idx) => (
                            <OptionCard
                              key={opt.id}
                              opt={opt}
                              product={product}
                              productId={product.id}
                              saving={updateOptMut.isPending && updateOptMut.variables?.id === opt.id}
                              onUpdate={(data) => updateOptMut.mutate(data)}
                              onAutoScheduleChange={(enabled) => updateAutoScheduleMut.mutateAsync({
                                id: opt.id,
                                autoScheduleEnabled: enabled ? 1 : 0,
                              })}
                              onDelete={() => deleteOptMut.mutate({ id: opt.id })}
                              allProducts={productsList as ProductWithRelations[] | undefined}
                              isFirst={idx === 0}
                              isLast={idx === product.options.length - 1}
                              onMoveUp={() => {
                                const ids = product.options.map(o => o.id);
                                const tmp = ids[idx - 1];
                                ids[idx - 1] = ids[idx];
                                ids[idx] = tmp;
                                reorderOptMut.mutate({ orderedIds: ids });
                              }}
                              onMoveDown={() => {
                                const ids = product.options.map(o => o.id);
                                const tmp = ids[idx + 1];
                                ids[idx + 1] = ids[idx];
                                ids[idx] = tmp;
                                reorderOptMut.mutate({ orderedIds: ids });
                              }}
                            />
                          ))}
                        </div>
                      )}

                      {/* Criar nova opção */}
                      <div data-testid="storefront-option-create-form" className="bg-black/20 border border-dashed border-green-500/30 rounded-lg p-3 space-y-3">
                        <p className="text-xs text-green-400 font-bold">+ Nova Opção de Compra</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 items-end">
                          <div className="col-span-1"><label className="text-xs text-gray-400 block mb-1">Nome da Opção</label><input value={newOptLabel} onChange={e => setNewOptLabel(e.target.value)} placeholder="Ex: Nome Aleatório" style={whiteInputStyle} /></div>
                          <div className="col-span-1"><label className="text-xs text-gray-400 block mb-1">Valor Principal</label><input value={newOptBasePrice} onChange={e => setNewOptBasePrice(e.target.value)} placeholder="Ex: 300,00" style={whiteInputStyle} /></div>
                          <div className="col-span-1"><label className="text-xs text-green-400 block mb-1">Valor Promocional (opcional)</label><input value={newOptPrice} onChange={e => setNewOptPrice(e.target.value)} placeholder="Ex: 100,00" style={whiteInputStyle} /></div>
                          <div className="col-span-1"><label className="text-xs text-red-300 block mb-1">Fim da Promoção (opcional)</label><input type="datetime-local" value={newOptPromoEndsAt} onChange={e => setNewOptPromoEndsAt(e.target.value)} style={whiteInputStyle} /></div>
                          <div className="col-span-1">
                            <label className="text-xs text-gray-400 block mb-1">Tipo</label>
                            <select value={newOptType} onChange={e => setNewOptType(e.target.value)} style={whiteInputStyle}>
                              <option value="standard">Padrão</option>
                              <option value="pdf_only">PDF Only</option>
                            </select>
                          </div>
                        </div>

                        {/* Forma de nome na criação */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="text-xs text-yellow-400 font-bold block mb-1">Forma de Nome do Documento</label>
                            <select value={newOptDocNameMode} onChange={e => setNewOptDocNameMode(e.target.value)} style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }}>
                              {docModes.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                            </select>
                          </div>
                          {newOptDocNameMode === 'custom' && (
                            <div>
                              <label className="text-xs text-yellow-300 block mb-1">Nome personalizado:</label>
                              <input value={newOptDocCustomName} onChange={e => setNewOptDocCustomName(e.target.value)} placeholder="Ex: joao-silva" style={{ ...whiteInputStyle, fontSize: '12px', padding: '6px 10px' }} />
                            </div>
                          )}
                        </div>

                        <p className="text-[10px] text-gray-500">Cada opção de compra é independente. Dentro dela você pode cadastrar várias categorias de preço acima.</p>

                        <StorefrontWallpaperEditor key={`new-option-wallpaper-${product.id}`} scope="option" value={newOptWallpaper} onChange={setNewOptWallpaper} product={product}
                          option={{ id: 0, label: newOptLabel, price: newOptPrice.trim() || newOptBasePrice, originalPrice: newOptPrice.trim() ? newOptBasePrice : null, questions: [], documents: [] }}
                          onUploadingChange={setNewOptWallpaperUploading} disabled={createOptMut.isPending} />

                        <Button onClick={() => {
                          if (newOptWallpaperUploading || createOptMut.isPending) return;
                          if (!newOptLabel.trim() || !newOptBasePrice.trim()) { toast.error("Preencha o nome da opção e o valor principal"); return; }
                          createOptMut.mutate({
                            productId: product.id, label: newOptLabel,
                            price: newOptPrice.trim() || newOptBasePrice,
                            originalPrice: newOptPrice.trim() ? newOptBasePrice : "",
                            promoEndsAt: newOptPrice.trim() && newOptPromoEndsAt ? new Date(newOptPromoEndsAt).getTime() : null,
                            type: newOptType, sortOrder: product.options.length,
                            docNameMode: newOptDocNameMode,
                            docCustomName: newOptDocNameMode === 'custom' ? newOptDocCustomName : '',
                            ...newOptWallpaper,
                          });
                        }} className="bg-green-600 hover:bg-green-700 text-white text-sm w-full" disabled={createOptMut.isPending || newOptWallpaperUploading}>
                          <Plus className="w-3 h-3 mr-1" /> {createOptMut.isPending ? "Criando..." : "Criar Opção"}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
