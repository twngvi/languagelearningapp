import {
  STORES,
  addRecord,
  deleteVocabularyRecord,
  getAllRecords,
  updateRecord,
} from './db.js';
import { vocabularyRow } from '../pages/vocabulary-page.js';
import { addVocabularyToSet, countSavedVocabularyInSet, createRandomWordSetColor, listWordSets, normalizeWordSetColor, parseBulkVocabulary, removeVocabularyFromSet, removeWordSet, saveWordSet, editWordSet } from './word-sets.js';
import { populateVoiceSelect, toggleSpeech } from './speech.js';
import { showAlert, showConfirm, showSelectPrompt, showPrompt } from './notifications.js';

export const vocabularyFields = ['word', 'meaning', 'pronunciation', 'example', 'notes'];

export async function listVocabulary() {
  const records = await getAllRecords(STORES.vocabulary);
  return records.sort((first, second) => first.word.localeCompare(second.word));
}

export async function initializeVocabularySetPage() {
  const view = document.querySelector('#app-view');
  const list = view.querySelector('[data-vocabulary-set-list]');
  const setId = list?.dataset.setId;
  if (!setId) throw new Error('Không xác định được bộ từ cần mở.');

  const [records, wordSets] = await Promise.all([listVocabulary(), listWordSets()]);
  let wordSet = wordSets.find((set) => set.id === setId);
  if (!wordSet) {
    view.querySelector('[data-vocabulary-set-title]').textContent = 'Không tìm thấy bộ từ';
    list.innerHTML = '<p class="empty-state">Bộ từ này không còn tồn tại.</p>';
    return;
  }

  const recordsById = new Map(records.map((record) => [record.id, record]));
  const setRecords = wordSet.vocabularyIds.map((id) => recordsById.get(id)).filter(Boolean);
  const setTitle = view.querySelector('[data-vocabulary-set-title]');
  setTitle.firstChild.textContent = `${wordSet.name} `;
  const detailForm = view.querySelector('[data-set-detail-form]');
  const detailVocabularyForm = view.querySelector('[data-detail-vocabulary-form]');
  const detailBulkForm = view.querySelector('[data-detail-bulk-form]');
  const detailPage = view.querySelector('.vocabulary-set-page');
  const selectionToolbar = view.querySelector('[data-vocabulary-selection-toolbar]');
  const selectedCount = view.querySelector('[data-vocabulary-selected-count]');
  const selectedVocabularyIds = new Set();
  let longPressTimer = null;
  let longPressPointerId = null;
  let longPressStartX = 0;
  let longPressStartY = 0;
  let completedLongPressPointerId = null;
  let completedLongPressVocabularyId = '';
  let suppressedLongPressClickId = '';
  let suppressedLongPressClickTimer = null;
  let editingDetailId = '';
  const closeVocabularyRowMenus = () => {
    list.querySelectorAll('[data-vocabulary-row-menu]').forEach((menu) => {
      menu.hidden = true;
      menu.classList.remove('opens-up');
      menu.style.maxHeight = '';
      menu.closest('.vocabulary-row-menu')
        ?.querySelector('[data-vocabulary-action="menu"]')
        ?.setAttribute('aria-expanded', 'false');
    });
  };
  const cancelLongPress = () => {
    if (longPressTimer !== null) window.clearTimeout(longPressTimer);
    longPressTimer = null;
    longPressPointerId = null;
  };
  const clearLongPressClickSuppression = () => {
    if (suppressedLongPressClickTimer !== null) window.clearTimeout(suppressedLongPressClickTimer);
    suppressedLongPressClickTimer = null;
    suppressedLongPressClickId = '';
  };
  const syncSelectionMode = () => {
    const selectionMode = selectedVocabularyIds.size > 0;
    detailPage.classList.toggle('is-selection-mode', selectionMode);
    selectionToolbar.hidden = !selectionMode;
    selectedCount.textContent = `${selectedVocabularyIds.size} từ`;
  };
  const syncDetailColor = (color) => {
    const normalizedColor = normalizeWordSetColor(color);
    detailForm.querySelector('[name="color"]').value = normalizedColor;
    detailForm.querySelectorAll('[data-detail-set-color]').forEach((swatch) => {
      const selected = swatch.dataset.detailSetColor === normalizedColor;
      swatch.classList.toggle('is-selected', selected);
      swatch.setAttribute('aria-pressed', String(selected));
    });
  };
  const setColor = normalizeWordSetColor(wordSet.color);
  view.style.setProperty('--set-color', setColor);
  detailPage.style.setProperty('--set-color', setColor);
  const search = view.querySelector('[data-vocabulary-set-search]');
  let sortDirection = 'asc';
  const renderSetList = () => {
    const visibleRecords = filterVocabulary(setRecords, { query: search.value })
      .sort((first, second) => {
        const favoriteOrder = Number(Boolean(second.favorite)) - Number(Boolean(first.favorite));
        if (favoriteOrder) return favoriteOrder;
        const wordOrder = first.word.localeCompare(second.word);
        return sortDirection === 'asc' ? wordOrder : -wordOrder;
      });
    view.querySelector('[data-vocabulary-set-count]').textContent = visibleRecords.length;
    selectedVocabularyIds.forEach((id) => {
      if (!setRecords.some((record) => record.id === id)) selectedVocabularyIds.delete(id);
    });
    list.innerHTML = visibleRecords.length
      ? visibleRecords.map((record) => vocabularyRow(record, { selectable: true })).join('')
      : `<p class="empty-state">${setRecords.length ? 'Không tìm thấy từ phù hợp.' : 'Bộ từ này chưa có từ nào.'}</p>`;
    // Restore checkbox checked state and row highlight after re-render
    selectedVocabularyIds.forEach((id) => {
      const row = list.querySelector(`[data-vocabulary-id="${id}"]`);
      if (!row) return;
      const cb = row.querySelector('[data-vocabulary-select]');
      if (cb) cb.checked = true;
      row.classList.add('is-selected');
    });
    syncSelectionMode();
  };
  search.addEventListener('input', renderSetList);
  renderSetList();

  list.addEventListener('pointerdown', (event) => {
    clearLongPressClickSuppression();
    if (longPressTimer !== null) cancelLongPress();
    if (event.button !== 0 || selectedVocabularyIds.size > 0) return;
    if (event.target.closest('button, input, select, textarea, a, label, [contenteditable="true"]')) return;
    const row = event.target.closest('.vocabulary-row[data-vocabulary-id]');
    if (!row) return;

    completedLongPressPointerId = null;
    completedLongPressVocabularyId = '';
    longPressPointerId = event.pointerId;
    longPressStartX = event.clientX;
    longPressStartY = event.clientY;
    longPressTimer = window.setTimeout(() => {
      longPressTimer = null;
      if (!row.isConnected || selectedVocabularyIds.size > 0) {
        longPressPointerId = null;
        return;
      }
      const vocabularyId = row.dataset.vocabularyId;
      selectedVocabularyIds.add(vocabularyId);
      row.classList.add('is-selected');
      const checkbox = row.querySelector('[data-vocabulary-select]');
      if (checkbox) checkbox.checked = true;
      completedLongPressPointerId = event.pointerId;
      completedLongPressVocabularyId = vocabularyId;
      syncSelectionMode();
    }, 500);
  }, { passive: true });
  list.addEventListener('pointermove', (event) => {
    if (event.pointerId !== longPressPointerId || longPressTimer === null) return;
    if (Math.hypot(event.clientX - longPressStartX, event.clientY - longPressStartY) > 10) {
      cancelLongPress();
    }
  }, { passive: true });
  list.addEventListener('pointerup', (event) => {
    const completedLongPress = completedLongPressPointerId === event.pointerId;
    const vocabularyId = completedLongPressVocabularyId;
    cancelLongPress();
    if (!completedLongPress) return;

    completedLongPressPointerId = null;
    completedLongPressVocabularyId = '';
    suppressedLongPressClickId = vocabularyId;
    suppressedLongPressClickTimer = window.setTimeout(clearLongPressClickSuppression, 1000);
  });
  list.addEventListener('pointercancel', (event) => {
    const completedLongPress = completedLongPressPointerId === event.pointerId;
    cancelLongPress();
    if (completedLongPress) {
      completedLongPressPointerId = null;
      completedLongPressVocabularyId = '';
      clearLongPressClickSuppression();
    }
  });
  list.addEventListener('click', (event) => {
    if (selectedVocabularyIds.size === 0) return;
    const row = event.target.closest('.vocabulary-row[data-vocabulary-id]');
    if (!row) return;
    const vocabularyId = row.dataset.vocabularyId;
    if (suppressedLongPressClickId === vocabularyId) {
      clearLongPressClickSuppression();
      return;
    }
    if (event.target.closest('button, input, select, textarea, a, label, [contenteditable="true"]')) return;
    if (selectedVocabularyIds.has(vocabularyId)) selectedVocabularyIds.delete(vocabularyId);
    else selectedVocabularyIds.add(vocabularyId);
    renderSetList();
  });

  view.addEventListener('click', async (event) => {
    const menuTrigger = event.target.closest('[data-vocabulary-action="menu"]');
    if (menuTrigger) {
      const menu = menuTrigger.closest('.vocabulary-row-menu')?.querySelector('[data-vocabulary-row-menu]');
      const shouldOpen = menu?.hidden;
      closeVocabularyRowMenus();
      if (menu && shouldOpen) {
        menu.hidden = false;
        const triggerRect = menuTrigger.getBoundingClientRect();
        const mobileNav = window.matchMedia('(max-width: 700px)').matches
          ? document.querySelector('.sidebar')
          : null;
        const bottomBoundary = mobileNav?.getBoundingClientRect().top ?? window.innerHeight;
        const menuHeight = menu.scrollHeight;
        const availableAbove = Math.max(0, triggerRect.top - 16);
        const availableBelow = Math.max(0, bottomBoundary - triggerRect.bottom - 4);
        const opensUp = availableBelow < menuHeight && availableAbove > availableBelow;
        const availableSpace = opensUp ? availableAbove : availableBelow;
        menu.classList.toggle('opens-up', opensUp);
        menu.style.maxHeight = `${Math.min(menuHeight, availableSpace)}px`;
        menuTrigger.setAttribute('aria-expanded', 'true');
      }
      return;
    }
    closeVocabularyRowMenus();
    const selectionAction = event.target.closest('[data-set-detail-action]')?.dataset.setDetailAction;
    if (selectionAction === 'sort-alpha') {
      sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
      const sortButton = view.querySelector('[data-set-detail-action="sort-alpha"]');
      sortButton.setAttribute('aria-label', sortDirection === 'asc' ? 'Sắp xếp A đến Z' : 'Sắp xếp Z đến A');
      sortButton.title = sortDirection === 'asc' ? 'Sắp xếp A đến Z' : 'Sắp xếp Z đến A';
      sortButton.querySelector('span').textContent = sortDirection === 'asc' ? '↑' : '↓';
      renderSetList();
      return;
    }
    if (selectionAction === 'select-all') {
      const visibleRecords = filterVocabulary(setRecords, { query: search.value });
      const allSelected = visibleRecords.length > 0 && visibleRecords.every((record) => selectedVocabularyIds.has(record.id));
      visibleRecords.forEach((record) => {
        if (allSelected) selectedVocabularyIds.delete(record.id);
        else selectedVocabularyIds.add(record.id);
      });
      renderSetList();
      return;
    }
    if (selectionAction === 'delete-selected' || selectionAction === 'move-selected') {
      const selectedRecords = setRecords.filter((record) => selectedVocabularyIds.has(record.id));
      if (!selectedRecords.length) return;
      try {
        if (selectionAction === 'delete-selected') {
          if (!await showConfirm(`Xóa vĩnh viễn ${selectedRecords.length} từ khỏi kho từ vựng và tất cả bộ từ?`, {
            title: 'Xóa từ đã chọn?',
            confirmLabel: 'Xóa vĩnh viễn',
            destructive: true,
          })) return;
          for (const record of selectedRecords) await removeVocabulary(record.id);
        } else {
          const otherSets = wordSets.filter((set) => set.id !== wordSet.id);
          if (!otherSets.length) {
            await showAlert('Bạn cần có một bộ từ khác để di chuyển.');
            return;
          }
          const targetId = await showSelectPrompt('Chọn bộ từ muốn chuyển các từ đã chọn đến:', {
            title: 'Di chuyển từ đã chọn',
            options: otherSets.map((set) => ({ value: set.id, label: set.name })),
            compactActions: true,
            confirmIconImage: 'image/2.png',
          });
          if (!targetId) return;
          const targetSet = otherSets.find((set) => set.id === targetId);
          if (!targetSet) {
            await showAlert('Không tìm thấy bộ từ đích.');
            return;
          }
          for (const record of selectedRecords) {
            await addVocabularyToSet(targetSet.id, record.id);
            await removeVocabularyFromSet(wordSet.id, record.id);
          }
        }
        selectedRecords.forEach((record) => {
          const index = setRecords.findIndex((item) => item.id === record.id);
          if (index >= 0) setRecords.splice(index, 1);
          selectedVocabularyIds.delete(record.id);
        });
        renderSetList();
      } catch (error) {
        console.error('Không thể xử lý các từ đã chọn:', error);
        await showAlert(`Không thể xử lý các từ đã chọn: ${error.message}`);
      }
      return;
    }
    const vocabularyAction = event.target.closest('[data-vocabulary-action]')?.dataset.vocabularyAction;
    if (vocabularyAction) {
      const row = event.target.closest('[data-vocabulary-id]');
      const record = row ? setRecords.find((item) => item.id === row.dataset.vocabularyId) : null;
      if (vocabularyAction === 'speak' && record) {
        toggleSpeech(event.target.closest('[data-vocabulary-action="speak"]'), record.word);
        return;
      }
      if (vocabularyAction === 'favorite' && record) {
        const updatedRecord = await editVocabulary({ ...record, favorite: !record.favorite });
        const index = setRecords.findIndex((item) => item.id === record.id);
        if (index >= 0) setRecords[index] = updatedRecord;
        renderSetList();
        return;
      }
      if (vocabularyAction === 'edit' && record) {
        editingDetailId = record.id;
        detailBulkForm.hidden = true;
        detailVocabularyForm.hidden = false;
        detailVocabularyForm.reset();
        [...detailVocabularyForm.elements].forEach((element) => {
          if (!element.name || element.name === 'id') return;
          if (element.type === 'checkbox') element.checked = Boolean(record[element.name]);
          else element.value = record[element.name] || '';
        });
        detailVocabularyForm.querySelector('[name="id"]').value = record.id;
        detailVocabularyForm.querySelector('[name="word"]').focus();
        return;
      }
      if (vocabularyAction === 'delete' && record && await showConfirm(`Xóa vĩnh viễn từ "${record.word}" khỏi kho từ vựng và tất cả bộ từ?`, {
        title: 'Xóa từ vựng?',
        confirmLabel: 'Xóa vĩnh viễn',
        destructive: true,
      })) {
        await removeVocabulary(record.id);
        const index = setRecords.findIndex((item) => item.id === record.id);
        if (index >= 0) setRecords.splice(index, 1);
        renderSetList();
        return;
      }
    }
    const action = event.target.closest('[data-set-detail-action]')?.dataset.setDetailAction;
    if (!action) return;
    try {
      if (action === 'bulk') {
        detailVocabularyForm.hidden = true;
        detailBulkForm.hidden = false;
        detailBulkForm.querySelector('[name="bulkText"]').focus();
      }
      if (action === 'new-word') {
        detailBulkForm.hidden = true;
        detailVocabularyForm.hidden = false;
        editingDetailId = '';
        detailVocabularyForm.reset();
        detailVocabularyForm.querySelector('[name="word"]').focus();
      }
      if (action === 'edit') {
        detailForm.hidden = false;
        detailForm.querySelector('[name="id"]').value = wordSet.id;
        detailForm.querySelector('[name="name"]').value = wordSet.name;
        syncDetailColor(wordSet.color);
      }
      if (action === 'cancel-edit') {
        detailForm.reset();
        detailForm.hidden = true;
      }
      if (action === 'cancel-new-word') {
        detailVocabularyForm.reset();
        editingDetailId = '';
        detailVocabularyForm.hidden = true;
      }
      if (action === 'cancel-bulk') {
        detailBulkForm.reset();
        detailBulkForm.hidden = true;
      }
      if (action === 'delete' && await showConfirm(`Xóa bộ từ "${wordSet.name}"? Các từ chỉ thuộc bộ này sẽ bị xóa khỏi kho; từ đang dùng ở bộ khác sẽ được giữ lại.`, {
        title: 'Xóa bộ từ?',
        confirmLabel: 'Xóa bộ và từ riêng',
        destructive: true,
      })) {
        await removeWordSet(wordSet.id);
        window.location.hash = '#vocabulary';
      }
    } catch (error) {
      console.error('Không thể cập nhật bộ từ:', error);
      await showAlert(`Không thể cập nhật bộ từ: ${error.message}`);
    }
  });

  view.addEventListener('change', (event) => {
    const checkbox = event.target.closest('[data-vocabulary-select]');
    if (checkbox) {
      if (checkbox.checked) selectedVocabularyIds.add(checkbox.dataset.vocabularySelect);
      else selectedVocabularyIds.delete(checkbox.dataset.vocabularySelect);
      checkbox.closest('[data-vocabulary-id]')?.classList.toggle('is-selected', checkbox.checked);
      renderSetList();
      return;
    }
  });

  detailForm.addEventListener('click', (event) => {
    const swatch = event.target.closest('[data-detail-set-color]');
    if (!swatch) return;
    detailForm.querySelector('[name="color"]').value = swatch.dataset.detailSetColor;
    detailForm.querySelectorAll('[data-detail-set-color]').forEach((item) => {
      const selected = item === swatch;
      item.classList.toggle('is-selected', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
  });

  detailForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const input = Object.fromEntries(new FormData(detailForm).entries());
      wordSet = await editWordSet({ ...wordSet, ...input, id: wordSet.id });
      setTitle.firstChild.textContent = `${wordSet.name} `;
      const updatedSetColor = normalizeWordSetColor(wordSet.color);
      view.style.setProperty('--set-color', updatedSetColor);
      detailPage.style.setProperty('--set-color', updatedSetColor);
      detailForm.hidden = true;
    } catch (error) {
      console.error('Không thể lưu chỉnh sửa bộ từ:', error);
      await showAlert(`Không thể lưu chỉnh sửa bộ từ: ${error.message}`);
    }
  });

  detailVocabularyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const input = Object.fromEntries([...detailVocabularyForm.elements]
        .filter((element) => element.name)
        .map((element) => [element.name, element.type === 'checkbox' ? element.checked : element.value]));
      input.wordSet = wordSet.name;
      input.wordSetIds = [wordSet.id];
      const savedRecord = editingDetailId
        ? await editVocabulary({ ...input, id: editingDetailId })
        : await saveVocabulary(input);
      if (!editingDetailId) {
        await addVocabularyToSet(wordSet.id, savedRecord.id);
        setRecords.push(savedRecord);
      } else {
        const index = setRecords.findIndex((item) => item.id === editingDetailId);
        if (index >= 0) setRecords[index] = savedRecord;
      }
      renderSetList();
      detailVocabularyForm.reset();
      editingDetailId = '';
      detailVocabularyForm.hidden = true;
    } catch (error) {
      console.error('Không thể thêm từ vào bộ từ:', error);
      await showAlert(`Không thể thêm từ vào bộ từ: ${error.message}`);
    }
  });

  const detailWordInput = detailVocabularyForm.querySelector('[name="word"]');
  const detailMeaningInput = detailVocabularyForm.querySelector('[name="meaning"]');
  const detailPronunciationInput = detailVocabularyForm.querySelector('[name="pronunciation"]');
  let detailTranslationTimer;
  let detailTranslationController;
  let detailPronunciationTimer;
  let detailPronunciationController;
  let detailLastAutoValue = '';
  const fillDetailPronunciation = async (english, source, sourceInput) => {
    detailPronunciationController = new AbortController();
    try {
      const result = await lookupEnglishWord(english, detailPronunciationController.signal);
      if (sourceInput.value.trim() === source && result.pronunciation) {
        detailPronunciationInput.value = result.pronunciation;
      }
    } catch (error) {
      if (error.name !== 'AbortError') console.info('Chưa thể tự động điền phiên âm:', error.message);
    }
  };
  const translateDetailWord = (sourceInput, targetInput, languagePair) => {
    const source = sourceInput.value.trim();
    clearTimeout(detailTranslationTimer);
    detailTranslationController?.abort();
    clearTimeout(detailPronunciationTimer);
    detailPronunciationController?.abort();
    if (!source || source.length < 2 || (targetInput.value && targetInput.value !== detailLastAutoValue)) return;
    detailTranslationTimer = setTimeout(async () => {
      detailTranslationController = new AbortController();
      try {
        const translation = languagePair === 'en|vi'
          ? await translateEnglishWord(source, detailTranslationController.signal)
          : await translateVietnameseWord(source, detailTranslationController.signal);
        if (sourceInput.value.trim() !== source) return;
        targetInput.value = translation;
        detailLastAutoValue = translation;
        if (languagePair === 'vi|en') await fillDetailPronunciation(translation, source, sourceInput);
      } catch (error) {
        if (error.name !== 'AbortError') console.info('Chưa thể tự động dịch từ:', error.message);
      }
    }, 800);
    if (languagePair === 'en|vi') {
      detailPronunciationTimer = setTimeout(() => fillDetailPronunciation(source, source, sourceInput), 900);
    }
  };
  detailWordInput.addEventListener('input', () => {
    detailLastAutoValue = detailMeaningInput.value;
    translateDetailWord(detailWordInput, detailMeaningInput, 'en|vi');
  });
  detailMeaningInput.addEventListener('input', () => {
    detailLastAutoValue = detailWordInput.value;
    translateDetailWord(detailMeaningInput, detailWordInput, 'vi|en');
  });

  detailBulkForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = detailBulkForm.querySelector('[type="submit"]');
    try {
      const preview = parseBulkVocabulary(new FormData(detailBulkForm).get('bulkText'));
      const invalid = preview.filter((item) => item.error);
      const valid = preview.filter((item) => item.data);
      if (invalid.length) {
        await showAlert(`Dòng không hợp lệ: ${invalid.map((item) => item.line).join(', ')}`, {
          title: 'Chưa thể nhập dữ liệu',
        });
        return;
      }
      const existingWords = new Set(setRecords.map((record) => record.word.toLocaleLowerCase()));
      const newItems = valid.filter((item) => !existingWords.has(item.data.word.toLocaleLowerCase()));
      if (!newItems.length) {
        await showAlert('Tất cả từ đã tồn tại trong bộ từ này.', { title: 'Không có từ mới' });
        return;
      }

      // Show loading state
      const originalLabel = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<img src="image/lưu.png" alt="">';
      submitBtn.classList.add('save-button');
      submitBtn.setAttribute('aria-label', 'Lưu dữ liệu');
      submitBtn.title = 'Lưu dữ liệu';

      // Helper: lookup pronunciation with timeout (3s) to avoid blocking UI
      const withTimeout = (promise, ms) => Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
      ]);
      const lookupBulkPronunciation = async (word) => {
        try {
          const result = await withTimeout(lookupEnglishWord(word), 3000);
          if (result.pronunciation) return result.pronunciation;
        } catch (error) {
          if (error.message !== 'timeout' && !/\s/.test(word)) throw error;
        }
        if (!/\s/.test(word)) return '';
        const parts = await Promise.allSettled(
          word.split(/\s+/).map(async (part) => {
            const result = await withTimeout(lookupEnglishWord(part), 3000);
            return result.pronunciation?.replace(/^\/|\/$/g, '') || '';
          })
        );
        const fulfilled = parts.filter((r) => r.status === 'fulfilled' && r.value).map((r) => r.value);
        return fulfilled.length ? `/${fulfilled.join(' ')}/` : '';
      };

      // Lookup all pronunciations in parallel
      const pronunciations = await Promise.allSettled(
        newItems.map((item) => lookupBulkPronunciation(item.data.word).catch(() => ''))
      );

      // Save words sequentially (IndexedDB is synchronous internally) with progress update
      let savedCount = 0;
      for (let i = 0; i < newItems.length; i++) {
        const item = newItems[i];
        const pronunciation = pronunciations[i].status === 'fulfilled' ? pronunciations[i].value : '';
        const savedRecord = await saveVocabulary({
          ...item.data,
          pronunciation,
          wordSet: wordSet.name,
          wordSetIds: [wordSet.id],
        });
        await addVocabularyToSet(wordSet.id, savedRecord.id);
        setRecords.push(savedRecord);
        existingWords.add(savedRecord.word.toLocaleLowerCase());
        savedCount++;
        submitBtn.innerHTML = '<img src="image/lưu.png" alt="">';
      }

      renderSetList();
      detailBulkForm.reset();
      detailBulkForm.hidden = true;
    } catch (error) {
      console.error('Không thể nhập từ hàng loạt vào bộ từ:', error);
      await showAlert(`Không thể nhập từ hàng loạt: ${error.message}`);
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalLabel?.trim()
        ? '<img src="image/lưu.png" alt="">'
        : '<img src="image/lưu.png" alt="">';
    }
  });

  const title = view.querySelector('[data-vocabulary-set-title]');
  title.addEventListener('click', () => {
    const input = document.createElement('input');
    input.className = 'inline-set-title-input';
    input.value = wordSet.name;
    input.setAttribute('aria-label', 'Tên bộ từ');
    title.replaceWith(input);
    input.focus();
    input.select();
    const finish = async (save) => {
      if (!input.isConnected) return;
      const name = input.value.trim();
      if (save && name && name !== wordSet.name) {
        try {
          wordSet = await editWordSet({ ...wordSet, name });
        } catch (error) {
          console.error('Không thể đổi tên bộ từ:', error);
          await showAlert(`Không thể đổi tên bộ từ: ${error.message}`);
        }
      }
      input.replaceWith(title);
      title.firstChild.textContent = `${wordSet.name} `;
    };
    input.addEventListener('blur', () => finish(true), { once: true });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      }
      if (event.key === 'Escape') {
        input.value = wordSet.name;
        input.blur();
      }
    });
  });
}

export function filterVocabulary(records, { query = '' } = {}) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return records.filter((record) => {
    const searchable = vocabularyFields
      .map((field) => String(record[field] || '').toLocaleLowerCase())
      .join(' ');
    return !normalizedQuery || searchable.includes(normalizedQuery);
  });
}

export function createVocabularyRecord(input) {
  const word = String(input.word || '').trim();
  const meaning = String(input.meaning || '').trim();
  if (!word || !meaning) {
    throw new TypeError('Từ tiếng Anh và nghĩa tiếng Việt là bắt buộc.');
  }

  return {
    word,
    meaning,
    pronunciation: String(input.pronunciation || '').trim(),
    example: String(input.example || '').trim(),
    notes: String(input.notes || '').trim(),
    wordSet: String(input.wordSet || '').trim(),
    wordSetIds: Array.isArray(input.wordSetIds) ? [...new Set(input.wordSetIds)] : [],
    topic: String(input.topic || '').trim(),
    favorite: Boolean(input.favorite),
    difficult: Boolean(input.difficult),
    dueForReview: Boolean(input.dueForReview),
    memorized: Boolean(input.memorized),
  };
}

export const saveVocabulary = (input) => addRecord(STORES.vocabulary, createVocabularyRecord(input));
export const editVocabulary = (record) => updateRecord(STORES.vocabulary, {
  ...record,
  ...createVocabularyRecord(record),
});
export const removeVocabulary = (id) => deleteVocabularyRecord(id);

export async function findDuplicateVocabulary(word, excludeId = '') {
  const normalizedWord = String(word || '').trim().toLocaleLowerCase();
  if (!normalizedWord) return undefined;
  const records = await listVocabulary();
  return records.find((record) => record.id !== excludeId
    && record.word.trim().toLocaleLowerCase() === normalizedWord);
}

export async function lookupEnglishWord(word, signal) {
  const normalizedWord = String(word || '').trim();
  if (!normalizedWord) throw new TypeError('Hãy nhập từ tiếng Anh trước khi tra cứu.');
  if (!/^[a-zA-Z][a-zA-Z\s'-]*$/.test(normalizedWord)) {
    throw new Error('Nguồn tra cứu này chỉ hỗ trợ từ hoặc cụm từ tiếng Anh.');
  }
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(normalizedWord)}`;
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (response.status === 404) {
    const pronunciation = await lookupFallbackPronunciation(normalizedWord, signal);
    if (pronunciation) return { word: normalizedWord, pronunciation, definitions: [], example: '', source: url };
    throw new Error('Không tìm thấy kết quả. Bạn vẫn có thể nhập nghĩa tiếng Việt thủ công.');
  }
  if (!response.ok) throw new Error(`Nguồn tra cứu trả về lỗi HTTP ${response.status}.`);
  const entries = await response.json();
  const entry = entries[0];
  const definitions = (entry.meanings || []).flatMap((meaning) => (meaning.definitions || [])
    .slice(0, 2).map((definition) => `${meaning.partOfSpeech}: ${definition.definition}`));
  const pronunciation = entry.phonetic
    || entry.phonetics?.find((item) => item.text)?.text
    || entry.meanings?.flatMap((meaning) => meaning.definitions || []).find((item) => item.phonetic)?.phonetic
    || await lookupFallbackPronunciation(normalizedWord, signal);
  return {
    word: entry.word || normalizedWord,
    pronunciation,
    definitions,
    example: entry.meanings?.flatMap((meaning) => meaning.definitions || []).find((item) => item.example)?.example || '',
    source: url,
  };
}

const phonemeMap = {
  AA: 'ɑ', AE: 'æ', AH: 'ə', AO: 'ɔ', AW: 'aʊ', AY: 'aɪ',
  B: 'b', CH: 'tʃ', D: 'd', DH: 'ð', EH: 'ɛ', ER: 'ər', EY: 'eɪ',
  F: 'f', G: 'ɡ', HH: 'h', IH: 'ɪ', IY: 'iː', JH: 'dʒ', K: 'k',
  L: 'l', M: 'm', N: 'n', NG: 'ŋ', OW: 'oʊ', OY: 'ɔɪ', P: 'p',
  R: 'r', S: 's', SH: 'ʃ', T: 't', TH: 'θ', UH: 'ʊ', UW: 'uː',
  V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'ʒ',
};

function arpabetToIpa(value) {
  const tokens = String(value || '').trim().split(/\s+/);
  let pronunciation = '';
  tokens.forEach((token) => {
    const stress = token.slice(-1);
    const phoneme = token.replace(/[012]$/, '');
    if (stress === '1') pronunciation += 'ˈ';
    pronunciation += phonemeMap[phoneme] || '';
  });
  return pronunciation ? `/${pronunciation}/` : '';
}

async function lookupFallbackPronunciation(word, signal) {
  const response = await fetch(`https://api.datamuse.com/words?sp=${encodeURIComponent(word)}&md=r&max=1`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) return '';
  const result = await response.json();
  const pronunciationTag = result[0]?.tags?.find((tag) => tag.startsWith('pron:'));
  return arpabetToIpa(pronunciationTag?.slice(5));
}

export async function translateEnglishWord(word, signal) {
  return translateText(word, 'en|vi', signal);
}

export async function translateVietnameseWord(text, signal) {
  return translateText(text, 'vi|en', signal);
}

async function translateText(text, languagePair, signal) {
  const normalizedText = String(text || '')
    .trim()
    .replace(/^[.,!?;:]+|[.,!?;:]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!normalizedText) throw new TypeError('Hãy nhập nội dung trước khi dịch.');
  if (languagePair === 'en|vi' && !/^[a-zA-Z][a-zA-Z0-9\s'’.,!?;:()\-/"“”‘’]*$/.test(normalizedText)) {
    throw new Error('Chỉ hỗ trợ từ hoặc câu tiếng Anh.');
  }
  const [sourceLanguage, targetLanguage] = languagePair.split('|');
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sourceLanguage}&tl=${targetLanguage}&dt=t&q=${encodeURIComponent(normalizedText)}`;
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) {
    if (response.status === 429) {
      throw new Error('Nguồn dịch trả về lỗi HTTP 429.');
    }
    throw new Error(`Nguồn dịch trả về lỗi HTTP ${response.status}.`);
  }
  const result = await response.json();
  const translation = Array.isArray(result[0])
    ? result[0].map((part) => part?.[0] || '').join('').trim()
    : '';
  if (!translation) throw new Error('Không tìm thấy bản dịch phù hợp.');
  return translation.replace(/^[.,!?;:]+|[.,!?;:]+$/g, '').trim();
}

export async function initializeVocabularyPage() {
  const view = document.querySelector('#app-view');
  let records = [];
  let wordSets = [];
  let editingId = null;
  let wordSetSortMode = 'newest';

  const form = view.querySelector('[data-vocabulary-form]');
  const bulkForm = view.querySelector('[data-bulk-form]');
  const setForm = view.querySelector('[data-set-form]');
  const setList = view.querySelector('[data-set-list]');
  let lookupController;
  let translationController;
  let translationTimer;
  let pronunciationController;
  let pronunciationTimer;
  let lastAutoMeaning = '';
  let lastAutoPronunciation = '';
  let translationDirection = 'en-vi';
  let translationBlockedUntil = 0;
  let selectedWordSetIds = [];
  const syncSetColorPalette = (color) => {
    const normalizedColor = normalizeWordSetColor(color);
    setForm.querySelector('[name="color"]').value = normalizedColor;
    setForm.querySelectorAll('[data-set-color]').forEach((swatch) => {
      const selected = swatch.dataset.setColor === normalizedColor;
      swatch.classList.toggle('is-selected', selected);
      swatch.setAttribute('aria-pressed', String(selected));
    });
  };
  const hideSetForm = ({ reset = false } = {}) => {
    if (reset) {
      setForm.reset();
      syncSetColorPalette(createRandomWordSetColor());
    }
    setForm.hidden = true;
  };
  const load = async () => {
    records = await listVocabulary();
    wordSets = await listWordSets();
    const sortedWordSets = [...wordSets].sort((first, second) => {
      if (wordSetSortMode === 'alpha-asc' || wordSetSortMode === 'alpha-desc') {
        const comparison = String(first.name || '').localeCompare(String(second.name || ''), 'vi', { sensitivity: 'base' });
        return wordSetSortMode === 'alpha-desc' ? -comparison : comparison;
      }
      const firstTime = Date.parse(first.createdAt || '') || 0;
      const secondTime = Date.parse(second.createdAt || '') || 0;
      return wordSetSortMode === 'oldest' ? firstTime - secondTime : secondTime - firstTime;
    });
    const vocabularyIds = new Set(records.map((record) => record.id));
    renderWordSetPicker();
    setList.innerHTML = sortedWordSets.length ? sortedWordSets.map((set, index) => `
      <article class="word-set-card" data-set-id="${set.id}" style="--set-color: ${normalizeWordSetColor(set.color)}">
        <img class="word-set-card-decoration" data-set-open src="image/hình gắn trên card bộ từ/${(index % 6) + 4}.png" alt="">
        <div class="word-set-card-content" data-set-open><h3>${set.name}</h3><span class="word-set-count">${countSavedVocabularyInSet(set, vocabularyIds)} từ</span></div>
        <div class="row-actions"><button class="secondary-button" data-set-action="add-word" type="button">+ Thêm từ</button><button class="secondary-button" data-set-action="manage" type="button">Quản lý từ</button><button class="icon-action edit-image-button" data-set-action="edit" type="button" aria-label="Chỉnh sửa bộ từ"><img src="image/Shinam.png" alt=""></button><button class="icon-action delete-image-button" data-set-action="delete" type="button" aria-label="Xóa bộ từ"><img src="image/nút xóa.png" alt=""></button></div>
      </article>`).join('') : '<p class="empty-state">Chưa có bộ từ nào.</p>';
  };

  const renderWordSetPicker = () => {
    const picker = form.querySelector('[data-word-set-picker]');
    const options = picker.querySelector('[data-word-set-options]');
    const query = picker.querySelector('[data-word-set-search]').value.trim().toLocaleLowerCase();
    const selectedSets = wordSets.filter((set) => selectedWordSetIds.includes(set.id));
    const visibleSets = wordSets
      .filter((set) => !query || set.name.toLocaleLowerCase().includes(query))
      .sort((first, second) => first.name.localeCompare(second.name));
    options.innerHTML = visibleSets.length
      ? visibleSets.map((set) => `<label class="word-set-option"><span>${set.name}</span><input type="checkbox" data-word-set-option="${set.id}" ${selectedWordSetIds.includes(set.id) ? 'checked' : ''}></label>`).join('')
      : '<p class="word-set-picker-empty">Không tìm thấy bộ từ.</p>';
    picker.querySelector('[data-word-set-toggle]').textContent = selectedSets.length
      ? selectedSets.map((set) => set.name).join(', ')
      : 'Chọn bộ từ';
    form.querySelector('[name="wordSet"]').value = selectedSets[0]?.name || '';
    form.querySelector('[name="wordSetIds"]').value = selectedWordSetIds.join(',');
  };

  const ensureWordSet = async (name) => {
    const normalizedName = String(name || '').trim();
    if (!normalizedName) return null;
    const existing = wordSets.find((set) => set.name.trim().toLocaleLowerCase() === normalizedName.toLocaleLowerCase());
    if (existing) return existing;
    const created = await saveWordSet({ name: normalizedName });
    wordSets = [...wordSets, created];
    return created;
  };

  const showForm = (record) => {
    editingId = record?.id || null;
    translationDirection = 'en-vi';
    lastAutoMeaning = '';
    lastAutoPronunciation = record?.pronunciation || '';
    form.hidden = false;
    form.querySelector('[data-word-label]').textContent = 'Từ tiếng Anh *';
    form.querySelector('[data-meaning-label]').textContent = 'Nghĩa tiếng Việt *';
    form.querySelector('[data-vocabulary-form-title]').textContent = editingId ? 'Chỉnh sửa từ' : 'Thêm từ mới';
    [...form.elements].forEach((element) => {
      if (!element.name) return;
      if (element.type === 'checkbox') element.checked = Boolean(record?.[element.name]);
      else element.value = record?.[element.name] || '';
    });
    selectedWordSetIds = record?.wordSetIds?.length
      ? [...record.wordSetIds]
      : wordSets.filter((set) => set.name === record?.wordSet).map((set) => set.id);
    renderWordSetPicker();
    form.querySelector('[name="word"]').focus();
    populateVoiceSelect(form.querySelector('[name="voice"]'));
    if ('speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        populateVoiceSelect(form.querySelector('[name="voice"]'));
      }, { once: true });
    }
  };

  const hideForm = () => {
    editingId = null;
    translationDirection = 'en-vi';
    translationController?.abort();
    pronunciationController?.abort();
    clearTimeout(translationTimer);
    clearTimeout(pronunciationTimer);
    lastAutoMeaning = '';
    lastAutoPronunciation = '';
    selectedWordSetIds = [];
    form.reset();
    form.querySelector('[data-word-label]').textContent = 'Từ tiếng Anh *';
    form.querySelector('[data-meaning-label]').textContent = 'Nghĩa tiếng Việt *';
    form.hidden = true;
  };

  form.querySelector('[data-vocabulary-action="swap-language"]').addEventListener('click', () => {
    const wordInput = form.querySelector('[name="word"]');
    const meaningInput = form.querySelector('[name="meaning"]');
    [wordInput.value, meaningInput.value] = [meaningInput.value, ''];
    translationDirection = translationDirection === 'en-vi' ? 'vi-en' : 'en-vi';
    lastAutoMeaning = '';
    lastAutoPronunciation = '';
    form.querySelector('[data-word-label]').textContent = translationDirection === 'en-vi' ? 'Từ tiếng Anh *' : 'Từ tiếng Việt *';
    form.querySelector('[data-meaning-label]').textContent = translationDirection === 'en-vi' ? 'Nghĩa tiếng Việt *' : 'Từ tiếng Anh *';
    wordInput.placeholder = translationDirection === 'en-vi' ? '' : 'Ví dụ: xin chào';
    meaningInput.placeholder = translationDirection === 'en-vi' ? '' : 'Ví dụ: hello';
    wordInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const wordSetPicker = form.querySelector('[data-word-set-picker]');
  wordSetPicker.querySelector('[data-word-set-toggle]').addEventListener('click', () => {
    const menu = wordSetPicker.querySelector('[data-word-set-menu]');
    menu.hidden = !menu.hidden;
    if (!menu.hidden) wordSetPicker.querySelector('[data-word-set-search]').focus();
  });
  wordSetPicker.querySelector('[data-word-set-search]').addEventListener('input', renderWordSetPicker);
  wordSetPicker.addEventListener('change', (event) => {
    const option = event.target.closest('[data-word-set-option]');
    if (!option) return;
    selectedWordSetIds = [...wordSetPicker.querySelectorAll('[data-word-set-option]:checked')].map((input) => input.dataset.wordSetOption);
    renderWordSetPicker();
  });
  wordSetPicker.querySelector('[data-word-set-create]').addEventListener('click', async () => {
    const input = wordSetPicker.querySelector('[data-word-set-new]');
    if (!input.value.trim()) return;
    try {
      const set = await ensureWordSet(input.value);
      selectedWordSetIds = [...new Set([...selectedWordSetIds, set.id])];
      input.value = '';
      renderWordSetPicker();
    } catch (error) {
      console.error('Không thể tạo bộ từ mới:', error);
      await showAlert(`Không thể tạo bộ từ mới: ${error.message}`);
    }
  });
  form.querySelector('[name="word"]').addEventListener('input', () => {
    const wordInput = form.querySelector('[name="word"]');
    const meaningInput = form.querySelector('[name="meaning"]');
    const lookupResult = view.querySelector('[data-lookup-result]');
    const word = wordInput.value.trim();
    updatePronunciation();

    clearTimeout(translationTimer);
    translationController?.abort();
    if (!word || word.length < 2) {
      if (meaningInput.value === lastAutoMeaning) meaningInput.value = '';
      lastAutoMeaning = '';
      if (lookupResult.dataset.lookupType === 'translation') lookupResult.textContent = '';
      return;
    }
    if (meaningInput.value && meaningInput.value !== lastAutoMeaning) return;
    if (Date.now() < translationBlockedUntil) {
      lookupResult.dataset.lookupType = 'translation';
      lookupResult.className = 'lookup-result is-error';
      lookupResult.textContent = 'Dịch tự động đang tạm giới hạn. Bạn có thể nhập nghĩa tiếng Việt thủ công.';
      return;
    }

    translationTimer = setTimeout(async () => {
      translationController = new AbortController();
      lookupResult.dataset.lookupType = 'translation';
      lookupResult.className = 'lookup-result is-loading';
      lookupResult.textContent = 'Đang gợi ý nghĩa tiếng Việt...';
      try {
        const translation = translationDirection === 'en-vi'
          ? await translateEnglishWord(word, translationController.signal)
          : await translateVietnameseWord(word, translationController.signal);
        if (wordInput.value.trim() !== word) return;
        const canApplyTranslation = !meaningInput.value || meaningInput.value === lastAutoMeaning;
        if (canApplyTranslation) {
          meaningInput.value = translation;
          lastAutoMeaning = translation;
          if (translationDirection === 'vi-en') updatePronunciation();
        }
        lookupResult.className = 'lookup-result is-success';
        lookupResult.textContent = canApplyTranslation
          ? `Đã tự động điền nghĩa: ${translation}`
          : `Gợi ý tham khảo: ${translation}`;
      } catch (error) {
        if (error.name === 'AbortError') return;
        console.error('Không thể tự động dịch từ vựng:', error);
        lookupResult.className = 'lookup-result is-error';
          if (error.message.includes('HTTP 429')) {
            translationBlockedUntil = Date.now() + 30000;
            lookupResult.textContent = 'Dịch tự động đang tạm giới hạn trong 30 giây. Bạn có thể nhập nghĩa tiếng Việt thủ công.';
          } else {
            lookupResult.textContent = `Chưa thể tự động gợi ý nghĩa: ${error.message}`;
          }
      }
    }, 800);
  });
  form.querySelector('[name="meaning"]').addEventListener('input', (event) => {
    if (event.target.value !== lastAutoMeaning) lastAutoMeaning = '';
    if (translationDirection === 'vi-en') updatePronunciation();
  });
  const updatePronunciation = () => {
    const wordInput = form.querySelector('[name="word"]');
    const meaningInput = form.querySelector('[name="meaning"]');
    const pronunciationInput = form.querySelector('[name="pronunciation"]');
    const englishInput = translationDirection === 'en-vi' ? wordInput : meaningInput;
    const englishText = englishInput.value.trim().replace(/[.,!?;:]+$/g, '').trim();

    clearTimeout(pronunciationTimer);
    pronunciationController?.abort();
    if (!englishText) {
      if (pronunciationInput.value === lastAutoPronunciation) pronunciationInput.value = '';
      lastAutoPronunciation = '';
      return;
    }
    if (pronunciationInput.value && pronunciationInput.value !== lastAutoPronunciation) return;

    pronunciationTimer = setTimeout(async () => {
      pronunciationController = new AbortController();
      try {
        const result = await lookupEnglishWord(englishText, pronunciationController.signal);
        const currentEnglishText = englishInput.value.trim().replace(/[.,!?;:]+$/g, '').trim();
        if (currentEnglishText !== englishText || !result.pronunciation) return;
        const canApplyPronunciation = !pronunciationInput.value
          || pronunciationInput.value === lastAutoPronunciation;
        if (canApplyPronunciation) {
          pronunciationInput.value = result.pronunciation;
          lastAutoPronunciation = result.pronunciation;
        }
      } catch (error) {
        if (error.name !== 'AbortError') {
          console.info('Chưa thể tự động điền phiên âm:', error.message);
        }
      }
    }, 650);
  };
  form.querySelector('[name="word"]').addEventListener('input', updatePronunciation);
  form.querySelector('[name="meaning"]').addEventListener('input', updatePronunciation);
  form.querySelector('[name="pronunciation"]').addEventListener('input', (event) => {
    if (event.target.value !== lastAutoPronunciation) lastAutoPronunciation = '';
  });
  view.addEventListener('click', async (event) => {
    const actionElement = event.target.closest('[data-vocabulary-action]');
    if (!actionElement) return;
    const action = actionElement.dataset.vocabularyAction;
    const row = actionElement.closest('[data-vocabulary-id]');
    const record = row ? records.find((item) => item.id === row.dataset.vocabularyId) : null;

    try {
      if (action === 'new') showForm();
      if (action === 'cancel') hideForm();
      if (action === 'edit' && record) showForm(record);
      if (action === 'favorite' && record) {
        await editVocabulary({ ...record, favorite: !record.favorite });
        await load();
      }
      if (action === 'delete' && record) {
        const confirmed = await showConfirm(`Xóa từ "${record.word}"? Dữ liệu học liên quan có thể không được khôi phục.`, {
          title: 'Xóa từ vựng?',
          confirmLabel: 'Xóa từ',
          destructive: true,
        });
        if (confirmed) {
          await removeVocabulary(record.id);
          await load();
        }
      }
      if (action === 'speak' && record && 'speechSynthesis' in window) {
        toggleSpeech(actionElement, record.word);
      }
      if (action === 'lookup') {
        const lookupResult = view.querySelector('[data-lookup-result]');
        try {
          lookupController?.abort();
          lookupController = new AbortController();
          const lookupWord = translationDirection === 'en-vi'
            ? form.querySelector('[name="word"]').value
            : form.querySelector('[name="meaning"]').value;
          const result = await lookupEnglishWord(lookupWord, lookupController.signal);
          form.querySelector('[name="pronunciation"]').value = result.pronunciation;
          form.querySelector('[name="example"]').value ||= result.example;
          lookupResult.className = 'lookup-result is-success';
          lookupResult.innerHTML = `<strong>Kết quả tham khảo (English)</strong><p>${result.definitions.map((item) => item.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]))).join('<br>') || 'Không có định nghĩa hiển thị.'}</p>`;
        } catch (error) {
          if (error.name === 'AbortError') return;
          console.error('Không thể tra cứu từ vựng:', error);
          lookupResult.className = 'lookup-result is-error';
          lookupResult.textContent = `Chưa tra được nghĩa lúc này: ${error.message}`;
        }
        return;
      }
      if (action === 'speak-form') {
        try {
          const speechText = translationDirection === 'en-vi'
            ? form.querySelector('[name="word"]').value
            : form.querySelector('[name="meaning"]').value;
          toggleSpeech(actionElement, speechText, {
            voiceName: form.querySelector('[name="voice"]').value,
            rate: form.querySelector('[name="rate"]').value,
          });
        } catch (error) {
          console.error('Không thể phát âm từ vựng:', error);
          const lookupResult = view.querySelector('[data-lookup-result]');
          lookupResult.className = 'lookup-result is-error';
          lookupResult.textContent = `Chưa thể phát âm: ${error.message}`;
        }
        return;
      }
      if (action === 'bulk') bulkForm.hidden = false;
      if (action === 'sets') {
        setForm.reset();
        syncSetColorPalette(createRandomWordSetColor());
        setForm.hidden = false;
      }
      if (action === 'cancel-bulk') bulkForm.hidden = true;
      if (action === 'cancel-set') {
        hideSetForm({ reset: true });
      }
    } catch (error) {
      console.error('Không thể cập nhật kho từ vựng:', error);
      await showAlert(`Không thể cập nhật từ vựng: ${error.message}`);
    }
  });

  view.addEventListener('click', (event) => {
    if (
      !setForm.hidden
      && !setForm.contains(event.target)
      && !event.target.closest('[data-vocabulary-action="sets"]')
      && !event.target.closest('[data-set-action="edit"]')
      && !event.target.closest('[data-set-open]')
    ) {
      event.preventDefault();
      event.stopPropagation();
      hideSetForm();
    }
  }, true);

  view.addEventListener('click', async (event) => {
    const sortButton = event.target.closest('[data-word-set-sort]');
    if (sortButton) {
      if (sortButton.dataset.wordSetSort === 'alpha-asc' || sortButton.dataset.wordSetSort === 'alpha-desc') {
        wordSetSortMode = wordSetSortMode === 'alpha-asc'
          ? 'alpha-desc'
          : 'alpha-asc';
        sortButton.dataset.wordSetSort = wordSetSortMode;
        sortButton.textContent = wordSetSortMode === 'alpha-desc' ? 'ZA' : 'AZ';
        sortButton.setAttribute('aria-label', wordSetSortMode === 'alpha-desc'
          ? 'Lọc bộ từ theo tên Z đến A'
          : 'Lọc bộ từ theo tên A đến Z');
        sortButton.title = wordSetSortMode === 'alpha-desc' ? 'Tên Z đến A' : 'Tên A đến Z';
      } else {
        wordSetSortMode = wordSetSortMode === 'alpha' || wordSetSortMode === 'oldest'
          ? 'newest'
          : 'oldest';
      }
      const dateButton = view.querySelector('[data-word-set-sort="newest"], [data-word-set-sort="oldest"]');
      if (dateButton) {
      dateButton.textContent = wordSetSortMode === 'oldest' ? '↑' : '↓';
      dateButton.setAttribute('aria-label', wordSetSortMode === 'oldest' ? 'Lọc bộ từ cũ nhất' : 'Lọc bộ từ mới nhất');
      dateButton.title = wordSetSortMode === 'oldest' ? 'Cũ nhất' : 'Mới nhất';
      }
      view.querySelectorAll('[data-word-set-sort]').forEach((button) => {
        const isDateButton = button.dataset.wordSetSort === 'oldest' || button.dataset.wordSetSort === 'newest';
        const selected = isDateButton
          ? wordSetSortMode === 'newest' || wordSetSortMode === 'oldest'
          : wordSetSortMode === 'alpha-asc' || wordSetSortMode === 'alpha-desc';
        button.classList.toggle('is-selected', selected);
      });
      await load();
      return;
    }
    const actionElement = event.target.closest('[data-set-action]');
    const setCard = event.target.closest('[data-set-id]');
    if (!setCard) return;
    if (!actionElement) {
      window.location.hash = `#vocabulary-set/${setCard.dataset.setId}`;
      return;
    }
    const sets = await listWordSets();
    const set = sets.find((item) => item.id === setCard.dataset.setId);
    try {
      if (actionElement.dataset.setAction === 'edit') {
        setForm.hidden = false;
        setForm.querySelector('[name="id"]').value = set.id;
        setForm.querySelector('[name="name"]').value = set.name;
        syncSetColorPalette(set.color);
      }
      if (actionElement.dataset.setAction === 'delete' && await showConfirm(`Xóa bộ từ "${set.name}"? Các từ chỉ thuộc bộ này sẽ bị xóa khỏi kho; từ đang dùng ở bộ khác sẽ được giữ lại.`, {
        title: 'Xóa bộ từ?',
        confirmLabel: 'Xóa bộ và từ riêng',
        destructive: true,
      })) {
        await removeWordSet(set.id);
        await load();
      }
      if (actionElement.dataset.setAction === 'manage') {
        const selected = await showPrompt(`Nhập ID từ muốn thêm vào "${set.name}". Bạn có thể dùng cùng một ID cho nhiều bộ.`);
        if (selected) {
          const vocabulary = records.find((record) => record.id === selected.trim());
          if (!vocabulary) throw new Error('Không tìm thấy ID từ vựng này.');
          await addVocabularyToSet(set.id, vocabulary.id);
          await load();
        }
      }
      if (actionElement.dataset.setAction === 'add-word') {
        showForm();
        selectedWordSetIds = [set.id];
        renderWordSetPicker();
      }
      if (actionElement.dataset.setAction === 'remove-word') {
        await removeVocabularyFromSet(set.id, actionElement.dataset.vocabularyId);
        await load();
      }
    } catch (error) {
      console.error('Không thể cập nhật bộ từ:', error);
      await showAlert(`Không thể cập nhật bộ từ: ${error.message}`);
    }
  });

  bulkForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = bulkForm.querySelector('[type="submit"]');
    const preview = parseBulkVocabulary(new FormData(bulkForm).get('bulkText'));
    const valid = preview.filter((item) => item.data);
    const invalid = preview.filter((item) => item.error);
    const duplicates = valid.filter((item) => records.some((record) => record.word.toLocaleLowerCase() === item.data.word.toLocaleLowerCase()));
    if (invalid.length) return showAlert(`Dòng không hợp lệ: ${invalid.map((item) => item.line).join(', ')}`, {
      title: 'Chưa thể nhập dữ liệu',
    });
    const previewText = valid.map((item) => `${item.data.word} - ${item.data.meaning}`).join('\n');
    if (!await showConfirm(`Xem trước ${valid.length} từ:\n\n${previewText}${duplicates.length ? `\n\nCảnh báo: ${duplicates.length} từ có thể đã tồn tại.` : ''}\n\nLưu các từ này?`, {
      title: 'Xác nhận nhập từ vựng',
      confirmLabel: 'Lưu dữ liệu',
    })) return;
    const originalLabel = submitBtn?.textContent;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<img src="image/lưu.png" alt="">';
      submitBtn.classList.add('save-button');
      submitBtn.setAttribute('aria-label', 'Lưu dữ liệu');
      submitBtn.title = 'Lưu dữ liệu';
    }
    try {
      await Promise.all(valid.map((item) => saveVocabulary(item.data)));
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<img src="image/lưu.png" alt="">';
        submitBtn.classList.add('save-button');
        submitBtn.setAttribute('aria-label', 'Xem trước và lưu');
        submitBtn.title = 'Xem trước và lưu';
      }
    }
    bulkForm.reset();
    bulkForm.hidden = true;
    await load();
  });

  setForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(setForm).entries());
    if (input.id) await editWordSet({ ...input, id: input.id });
    else await saveWordSet(input);
    setForm.reset();
    syncSetColorPalette(createRandomWordSetColor());
    setForm.hidden = true;
    await load();
  });

  setForm.addEventListener('click', (event) => {
    const swatch = event.target.closest('[data-set-color]');
    if (!swatch) return;
    setForm.querySelector('[name="color"]').value = swatch.dataset.setColor;
    setForm.querySelectorAll('[data-set-color]').forEach((item) => {
      const selected = item === swatch;
      item.classList.toggle('is-selected', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = Object.fromEntries([...form.elements]
      .filter((element) => element.name)
      .map((element) => [element.name, element.type === 'checkbox' ? element.checked : element.value]));
    if (translationDirection === 'vi-en') {
    [input.word, input.meaning] = [input.meaning, input.word];
    }
    try {
      input.wordSetIds = input.wordSetIds
        ? input.wordSetIds.split(',').filter(Boolean)
        : [];
      input.wordSet = wordSets.find((set) => set.id === input.wordSetIds[0])?.name || '';
      const duplicate = await findDuplicateVocabulary(input.word, editingId);
      if (duplicate && !await showConfirm(`Từ "${duplicate.word}" có thể đã tồn tại. Vẫn lưu bản ghi này?`, {
        title: 'Từ có thể bị trùng',
        confirmLabel: 'Vẫn lưu',
      })) return;
      const savedRecord = editingId
        ? await editVocabulary({ ...input, id: editingId })
        : await saveVocabulary(input);
      const selectedSetIds = input.wordSetIds;
      const sets = await listWordSets();
      for (const set of sets) {
        if ((set.vocabularyIds || []).includes(savedRecord.id) && !selectedSetIds.includes(set.id)) {
          await removeVocabularyFromSet(set.id, savedRecord.id);
        }
      }
      for (const setId of selectedSetIds) await addVocabularyToSet(setId, savedRecord.id);
      hideForm();
      await load();
    } catch (error) {
      console.error('Không thể lưu từ vựng:', error);
      await showAlert(`Không thể lưu từ vựng: ${error.message}`);
    }
  });

  await load();

  const pendingAction = sessionStorage.getItem('vocabulary-action');
  if (pendingAction) {
    sessionStorage.removeItem('vocabulary-action');
    if (pendingAction === 'bulk') bulkForm.hidden = false;
    if (pendingAction === 'sets') {
      setForm.reset();
    syncSetColorPalette(createRandomWordSetColor());
      setForm.hidden = false;
    }
    if (pendingAction === 'new') {
      const setId = sessionStorage.getItem('vocabulary-action-set-id');
      sessionStorage.removeItem('vocabulary-action-set-id');
      showForm();
      if (setId && wordSets.some((set) => set.id === setId)) {
        selectedWordSetIds = [setId];
        renderWordSetPicker();
      }
    }
  }
}