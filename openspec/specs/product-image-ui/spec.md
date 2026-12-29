# Product Image UI Specification

## Purpose
Defines product photo attachment/management inside the Product Catalog modal and live side preview + click-to-zoom lightbox visual recognition in the Point of Sale search interface.

## Requirements

### Requirement: Product Catalog Photo Attachment and Management
The Product Catalog (`ProductListView.vue`) SHALL allow authorized users to attach, paste, drag-and-drop, replace, or remove an optional photo for any product inside the Create/Edit Product modal without adding a dedicated photo column to the catalog table.

#### Scenario: Attaching a photo via file picker, drag-and-drop, or clipboard paste
- **WHEN** a user opens the Create or Edit Product modal and selects an image file, drops an image onto the photo dropzone, or presses `Ctrl+V` with an image on the clipboard
- **THEN** the modal compresses the image (`<= 600px` longest side, uncropped), renders an immediate `object-fit: contain` preview, and uploads it via `PUT /api/products/:id/image` on save (or immediately after creation for new products)

#### Scenario: Replacing or removing an existing product photo
- **WHEN** a user edits a product that already has a photo and either chooses a replacement image or clicks Remove
- **THEN** saving persists the updated photo (updating `imageUpdatedAt`) or deletes it via `DELETE /api/products/:id/image` (`hasImage: false`) and immediately reflects the change in the catalog modal and POS preview

### Requirement: POS Search Live Side Preview and Zoom Lightbox
The POS quick-entry search panel (`PosQuickEntryBar.vue`) SHALL keep search result rows compact without inline row thumbnails, display a live uncropped side preview panel synced to both hover and keyboard navigation, and open a zoom lightbox when clicking the preview image without adding the item.

#### Scenario: Live large side preview synced to both hover and arrow keys
- **WHEN** search results are open and the cashier moves through rows using mouse hover OR `ArrowUp` / `ArrowDown` keys
- **THEN** the side preview pane (`object-fit: contain`) immediately updates to show the highlighted product's photo (or a same-sized calm placeholder when the highlighted product has no photo) along with its name and reference, without adding inline thumbnails to search rows or cart rows

#### Scenario: Clicking the side preview zooms without adding the item while Enter still adds
- **WHEN** the cashier clicks the product photo in the side preview pane
- **THEN** the uncropped zoom lightbox (`ImageLightboxModal`) opens for that product (`object-fit: contain`, dismissible via `Escape` or backdrop click) and the product is NOT added to the cart
- **WHEN** the cashier presses `Enter` while a search row is highlighted
- **THEN** the highlighted product is still added (or latched for quantity entry in `F2` mode) exactly as before
