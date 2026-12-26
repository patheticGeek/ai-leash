import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { AtSign, Camera, File, Image } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";

export interface AttachSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  // Why no images can go with a message.
  noImages?: string;
  onTakePhoto: () => void;
  onPickPhotos: () => void;
  onPickFiles: () => void;
  onMention: () => void;
}

// What can go with a message: something from the phone, or a mention of what's
// on the computer.
export function AttachSheet({
  isOpen,
  onOpenChange,
  noImages,
  onTakePhoto,
  onPickPhotos,
  onPickFiles,
  onMention,
}: AttachSheetProps) {
  const rows = [
    ...(noImages
      ? []
      : [
          {
            id: "camera",
            label: "Take a photo",
            icon: Camera,
            run: onTakePhoto,
          },
          { id: "photos", label: "Photos", icon: Image, run: onPickPhotos },
        ]),
    { id: "files", label: "Files on this phone", icon: File, run: onPickFiles },
    {
      id: "mention",
      label: "Mention a file or thread",
      icon: AtSign,
      run: onMention,
    },
  ];
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Attach"
      height="hug"
    >
      <VStack gap={2}>
        <Text type="label">Attach</Text>
        <PanelRows
          label="Attach"
          isInset={false}
          onActivate={(id) => rows.find((row) => row.id === id)?.run()}
          rows={rows.map(({ id, label, icon }) => ({
            id,
            label,
            startContent: <Icon icon={icon} color="secondary" />,
          }))}
        />
        {noImages && (
          <Text type="supporting" color="secondary">
            {noImages}
          </Text>
        )}
      </VStack>
    </BottomSheet>
  );
}
