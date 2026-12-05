export const generateUUID = async () => {
    const uuidv4 = await import('uuid').then(module => module.v4);
    return uuidv4();
}


export const validateUUID = async (uuid:string) => {

    const validate =await import('uuid').then(module => module.validate);
    return validate(uuid)

}