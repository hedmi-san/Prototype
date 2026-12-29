## ADDED Requirements

### Requirement: Product Catalog Photo Attachment and Management
The Product Catalog (`ProductListView.vue`) SHALL allow authorized users to attach, paste, drag-and-drop, replace, or remove an optional photo for any product and display uniform thumbnails in the catalog list.

#### Scenario: Attaching a photo via file picker, drag-and-drop, or clipboard paste
- **WHEN** a user opens the Create or Edit Product modal and selects an image file, drops an image onto the photo dropzone, or presses `Ctrl+V` with an image on the clipboard
- **THEN** the modal compresses the image (`<= 600px` longest side, uncropped), renders an immediate `object-fit: contain` preview, and uploads it via `PUT /api/products/:id/image` on save (or immediately after creation for new products)

#### Scenario: Replacing or removing an existing product photo
- **WHEN** a user edits a product that already has a photo and either chooses a replacement image or clicks Remove
- **THEN** saving persists the updated photo (updating `imageUpdatedAt`) or deletes it via `DELETE /api/products/:id/image` (`hasImage: false`) and immediately reflects the change in the catalog and POS

#### Scenario: Uniform thumbnail column in Product Catalog
- **WHEN** the Product Catalog table renders products with and without photos
- **THEN** every row renders a fixed-size square thumbnail (`object-fit: contain`) or an identical-dimension placeholder icon so rows remain aligned without shifting; clicking a photo thumbnail opens the uncropped zoom lightbox

### Requirement: POS Search Results Thumbnails, Live Preview, and Isolated Zoom
The POS quick-entry search panel (`PosQuickEntryBar.vue`) SHALL display fixed-size product thumbnails (and matching placeholders), show a live large preview synced to both hover and keyboard navigation, and isolate thumbnail clicks for zooming without adding items.

#### Scenario: Same-sized placeholders prevent row jumping
- **WHEN** live search results mix products with photos and products without photos
- **THEN** every result row displays a fixed `36×36` thumbnail frame (`object-fit: contain`) or an identical `36×36` placeholder icon so text columns align cleanly without layout shift

#### Scenario: Live large preview synced to both hover and arrow keys
- **WHEN** search results are open and the cashier moves through rows using mouse hover OR `ArrowUp` / `ArrowDown` keys
- **THEN** a large uncropped preview panel (`object-fit: contain`) immediately updates to show the highlighted product's photo (or a calm placeholder when the highlighted product has no photo) along with its name and reference

#### Scenario: Clicking a thumbnail zooms without adding the item while Enter still adds
- **WHEN** the cashier clicks a product's thumbnail in the live search results
- **THEN** the uncropped zoom lightbox opens for that product and the product is NOT added to the cart or latched into quantity entry
- **WHEN** the cashier presses `Enter` while a search row is highlighted
- **THEN** the highlighted product is still added (or latched for quantity entry in `F2` mode) exactly as before

### Requirement: POS Cart Row Thumbnails with Click-to-Zoom Lightbox
The POS active ticket cart (`CreateSaleView.vue`) SHALL display fixed-size thumbnails (and matching placeholders) beside each product line so cashiers can verify items at a glance and zoom photos to confirm parts with customers.

#### Scenario: Clicking a cart thumbnail opens uncropped zoom lightbox
- **WHEN** a cashier clicks the thumbnail of a product line in the active POS cart
- **THEN** a clean modal lightbox displays the full uncropped product photo (`object-fit: contain`, up to `600px` natural size) with the product's name and reference, dismissible via `Escape`, close button, or backdrop click without affecting the active ticket
