"use client";

import {
  NAME_MAX_LENGTH,
  PROFESSION_MAX_LENGTH,
  SHORT_BIOGRAPHY_MAX_LENGTH,
  SURNAME_MAX_LENGTH,
} from "@repo/common-lib/constants/validation";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import FormComponent from "@/lib/components/form-component";
import {
  ButtonStepBackFunnel,
  ButtonSubmitFunnel,
  ContainerFormFunnel,
  useFunnelActions,
  useFunnelState,
} from "./funnel.provider";

// Name and surname are required (no Skip); profession and bio are optional.
export default function Step2() {
  const t = useTranslations("editUser.profile");
  const { user, setInputs, handleOnChange } = useFunnelActions();
  const { inputs, inputErrors } = useFunnelState();
  const nameRef = useRef<HTMLInputElement>(null);
  const surnameRef = useRef<HTMLInputElement>(null);
  const professionRef = useRef<HTMLInputElement>(null);
  const shortBioRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setInputs(
      nameRef?.current,
      surnameRef?.current,
      professionRef?.current,
      shortBioRef?.current,
    );
  }, [setInputs]);
  return (
    <ContainerFormFunnel>
      <FormComponent.LabelInput
        ref={nameRef}
        label={t("firstName.label")}
        type="text"
        id="name"
        name="name"
        maxChars={NAME_MAX_LENGTH}
        defaultValue={
          inputs?.name || (user as { name?: string })?.name || undefined
        }
        placeholder={t("firstName.placeholder")}
        autoComplete="given-name"
        required
        autoFocus
        error={inputErrors?.name}
        onChange={handleOnChange}
      />

      {/* Surname Field */}
      <FormComponent.LabelInput
        ref={surnameRef}
        label={t("lastName.label")}
        type="text"
        id="surname"
        name="surname"
        maxChars={SURNAME_MAX_LENGTH}
        defaultValue={
          inputs?.surname ||
          (user as { surname?: string })?.surname ||
          undefined
        }
        placeholder={t("lastName.placeholder")}
        autoComplete="family-name"
        required
        error={inputErrors?.surname}
        onChange={handleOnChange}
      />

      {/* Profession Field */}
      <FormComponent.LabelInput
        ref={professionRef}
        label={t("profession.label")}
        type="text"
        id="profession"
        name="profession"
        maxChars={PROFESSION_MAX_LENGTH}
        defaultValue={
          inputs?.profession || (user as any)?.profession || undefined
        }
        placeholder={t("profession.placeholder")}
        autoComplete="organization-title"
        error={inputErrors?.profession}
        onChange={handleOnChange}
      />

      {/* Description Field */}
      <FormComponent.LabelTextarea
        ref={shortBioRef}
        label={t("shortBio.label")}
        id="short_biography"
        name="short_biography"
        maxChars={SHORT_BIOGRAPHY_MAX_LENGTH}
        defaultValue={
          inputs?.short_biography || (user as any)?.short_biography || undefined
        }
        placeholder={t("shortBio.placeholder")}
        rows={4}
        error={inputErrors?.short_biography}
        onChange={handleOnChange}
      />
      <ButtonSubmitFunnel />
      <ButtonStepBackFunnel />
    </ContainerFormFunnel>
  );
}
