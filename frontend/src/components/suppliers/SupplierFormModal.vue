<script setup lang="ts">
import { ref, watch } from 'vue';
import type { Supplier } from '../../types';
import { supplierService, type CreateSupplierDto, type UpdateSupplierDto } from '../../services/supplier.service';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';

interface Props {
  modelValue: boolean;
  supplier?: Supplier | null;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void;
  (e: 'saved', supplier: Supplier): void;
}>();

const code = ref('');
const name = ref('');
const phone = ref('');
const email = ref('');
const address = ref('');
const rc = ref('');
const nif = ref('');
const art = ref('');
const activite = ref('');
const nis = ref('');
const numFiscal = ref('');
const openingBalance = ref<number>(0);
const active = ref(true);

const submitting = ref(false);
const errorMessage = ref('');

watch(
  () => props.modelValue,
  (isOpen) => {
    if (isOpen) {
      errorMessage.value = '';
      submitting.value = false;
      if (props.supplier) {
        code.value = props.supplier.code;
        name.value = props.supplier.name;
        phone.value = props.supplier.phone || '';
        email.value = props.supplier.email || '';
        address.value = props.supplier.address || '';
        rc.value = props.supplier.rc || '';
        nif.value = props.supplier.nif || '';
        art.value = props.supplier.art || '';
        activite.value = props.supplier.activite || '';
        nis.value = props.supplier.nis || '';
        numFiscal.value = props.supplier.numFiscal || '';
        openingBalance.value = props.supplier.openingBalance;
        active.value = props.supplier.active;
      } else {
        code.value = '';
        name.value = '';
        phone.value = '';
        email.value = '';
        address.value = '';
        rc.value = '';
        nif.value = '';
        art.value = '';
        activite.value = '';
        nis.value = '';
        numFiscal.value = '';
        openingBalance.value = 0;
        active.value = true;
      }
    }
  }
);

async function submitForm() {
  errorMessage.value = '';
  if (!name.value.trim()) {
    errorMessage.value = 'Le nom du fournisseur ou de la société est obligatoire.';
    return;
  }

  submitting.value = true;
  try {
    if (props.supplier) {
      const updateData: UpdateSupplierDto = {
        name: name.value.trim(),
        phone: phone.value.trim() || '',
        email: email.value.trim() || '',
        address: address.value.trim() || '',
        rc: rc.value.trim() || '',
        nif: nif.value.trim() || '',
        art: art.value.trim() || '',
        activite: activite.value.trim() || '',
        nis: nis.value.trim() || '',
        numFiscal: numFiscal.value.trim() || '',
        active: props.supplier.isDefault ? true : active.value,
      };
      const updated = await supplierService.updateSupplier(props.supplier.id, updateData);
      emit('saved', updated);
    } else {
      const createData: CreateSupplierDto = {
        code: code.value.trim() || undefined,
        name: name.value.trim(),
        phone: phone.value.trim() || undefined,
        email: email.value.trim() || undefined,
        address: address.value.trim() || undefined,
        rc: rc.value.trim() || undefined,
        nif: nif.value.trim() || undefined,
        art: art.value.trim() || undefined,
        activite: activite.value.trim() || undefined,
        nis: nis.value.trim() || undefined,
        numFiscal: numFiscal.value.trim() || undefined,
        openingBalance: Number(openingBalance.value) || 0,
      };
      const created = await supplierService.createSupplier(createData);
      emit('saved', created);
    }
    emit('update:modelValue', false);
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || err.message || "Erreur lors de l'enregistrement du fournisseur";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    :title="props.supplier ? 'Modifier les Informations du Fournisseur' : 'Ajouter un Nouveau Fournisseur'"
    max-width="580px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="supplier-form">
      <div v-if="errorMessage" class="error-banner">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        <span>{{ errorMessage }}</span>
      </div>

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label">Code Fournisseur (Optionnel)</label>
          <input
            v-model="code"
            type="text"
            placeholder="Auto: FRN-0001"
            :disabled="!!props.supplier"
            class="form-input"
          />
        </div>

        <div class="form-group">
          <label class="form-label">Nom / Raison Sociale <span class="required-star">*</span></label>
          <input
            v-model="name"
            type="text"
            placeholder="Ex: SARL Import Outillage Industriel"
            class="form-input"
            autofocus
          />
        </div>
      </div>

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label">Téléphone</label>
          <input
            v-model="phone"
            type="text"
            placeholder="Ex: +213 550 12 34 56"
            class="form-input"
          />
        </div>

        <div class="form-group">
          <label class="form-label">Email</label>
          <input
            v-model="email"
            type="email"
            placeholder="contact@fournisseur.dz"
            class="form-input"
          />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Adresse / Localisation</label>
        <textarea
          v-model="address"
          rows="2"
          placeholder="Ex: Zone Industrielle Rouiba, Alger"
          class="form-textarea"
        ></textarea>
      </div>

      <!-- Optional Fiscal Identifiers -->
      <div class="fiscal-section">
        <div class="section-title">
          <span>Identifiants Fiscaux</span>
          <span class="fiscal-badge-opt">Tous optionnels</span>
        </div>

        <div class="form-grid-2">
          <div class="form-group">
            <label class="form-label">Registre de Commerce (RC)</label>
            <input v-model="rc" type="text" placeholder="Ex: 16/00-0123456B19" class="form-input" />
          </div>

          <div class="form-group">
            <label class="form-label">Article d'Imposition (ART)</label>
            <input v-model="art" type="text" placeholder="Ex: 16012345678" class="form-input" />
          </div>
        </div>

        <div class="form-grid-3">
          <div class="form-group">
            <label class="form-label">NIF</label>
            <input v-model="nif" type="text" placeholder="Identifiant Fiscal" class="form-input" />
          </div>

          <div class="form-group">
            <label class="form-label">NIS</label>
            <input v-model="nis" type="text" placeholder="Statistique" class="form-input" />
          </div>

          <div class="form-group">
            <label class="form-label">Activité</label>
            <input v-model="activite" type="text" placeholder="Secteur d'activité" class="form-input" />
          </div>
        </div>
      </div>

      <!-- Opening Balance (create only) -->
      <div v-if="!props.supplier" class="opening-section">
        <div class="form-group">
          <label class="form-label">Solde Initial Antérieur (DZD)</label>
          <input
            v-model.number="openingBalance"
            type="number"
            step="any"
            placeholder="0.00 (Positif = Dette à payer, Négatif = Avance versée)"
            class="form-input"
          />
          <span class="help-text">Positif si vous devez déjà au fournisseur, négatif si vous avez une avance chez lui.</span>
        </div>
      </div>

      <div v-if="props.supplier && !props.supplier.isDefault" class="form-group form-checkbox-group">
        <label class="checkbox-label">
          <input v-model="active" type="checkbox" />
          <span>Fournisseur Actif (Autorisé aux achats)</span>
        </label>
      </div>
    </div>

    <template #footer>
      <AppButton variant="secondary" :disabled="submitting" @click="emit('update:modelValue', false)">
        Annuler
      </AppButton>
      <AppButton variant="primary" :loading="submitting" @click="submitForm">
        {{ props.supplier ? 'Mettre à jour' : 'Créer le Fournisseur' }}
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.supplier-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 10px 12px;
  border-radius: 6px;
  font-size: 13px;
}

.form-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}

.form-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.form-label {
  font-size: 12.5px;
  font-weight: 600;
  color: #404040;
}

.required-star {
  color: #dc2626;
}

.form-input,
.form-textarea {
  padding: 8px 10px;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  font-size: 13.5px;
  color: #171717;
  background: #ffffff;
  font-family: inherit;
}

.form-input:focus,
.form-textarea:focus {
  outline: none;
  border-color: #171717;
}

.form-input:disabled {
  background: #f5f5f5;
  color: #737373;
}

.fiscal-section {
  background: #fafafa;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  font-weight: 700;
  color: #262626;
}

.fiscal-badge-opt {
  font-size: 11px;
  font-weight: 600;
  background: #e5e5e5;
  color: #525252;
  padding: 2px 8px;
  border-radius: 999px;
}

.opening-section {
  border-top: 1px solid #e5e5e5;
  padding-top: 12px;
}

.help-text {
  font-size: 11.5px;
  color: #737373;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #262626;
  cursor: pointer;
}
</style>
